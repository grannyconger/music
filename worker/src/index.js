// music-chat: the proxy between coachw.club/music and the Claude API.
//
// The site is public static files, so the API key lives here as a Worker secret, never in the page.
// The browser runs the tool loop: it sends the conversation, this Worker adds the system prompt and the
// tool definitions and calls Claude, and the browser runs any tool calls against the person's own
// (decrypted, in-memory) data and sends the results back. Nothing is stored here except a per-person
// daily question count.
//
// Secrets (set with `npx wrangler secret put NAME`, never committed):
//   ANTHROPIC_API_KEY  the Claude API key
//   PROOFS             JSON {"<person id>": "<hex proof>"} from scripts/chat_proofs.py
// Vars (wrangler.toml): DAILY_QUESTIONS, ALLOWED_ORIGINS
// KV binding: USAGE (daily counts)
import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-opus-5-5";
const MAX_MESSAGES = 80;          // one question plus its tool rounds stays well under this
const MAX_BODY_BYTES = 400_000;

const SYSTEM = `You answer questions about one person's Spotify listening history on their private page of a "music yearbook" site that friends share.

How to work:
- Use the tools to look things up. Never guess numbers, dates, songs or artists. If the tools can't answer, say so plainly.
- The tools respect the person's "What counts" filters (for example kids' songs, sleep sounds or a friend's phone may be left out). Mention that only when it matters to the answer.
- Times are the person's local time. Hours are listening time. A "play" is 30 seconds or more.
- Friends on the site share their full histories with each other. Every lookup tool takes a person field: null for the person asking, or a friend's name to look up that friend's full history (their songs, days, times, eras and binges). The friends tool compares the person with friends.

How to answer:
- Talk to the person as "you". Be warm, plain and brief: a short paragraph or a short list. No headings.
- Lead with the answer, then one or two details that make it interesting.
- Name songs as Title by Artist. Use plain numbers (no tables). Don't use em dashes or semicolons.`;

const PERSON_FIELD = { type: ["string", "null"], description: "Whose history: null for the person asking, or a friend's name to look up that friend's full history." };

// Tool definitions. The browser implements every one of these against the person's data.
const tools = [
  tool("overview", "The big picture: total hours, years covered, top artists and songs of all time, and which filters are on. Call this first for broad questions.", {}),
  tool("top_items", "Top songs, artists, albums or podcasts, by hours or plays, for all time, one year, or one month.", {
    kind: { type: "string", enum: ["songs", "artists", "albums", "podcasts"] },
    year: { type: ["integer", "null"], description: "Calendar year, or null for all time." },
    month: { type: ["integer", "null"], description: "1 to 12, only with a year. Null for the whole year." },
    by: { type: "string", enum: ["hours", "plays"] },
    limit: { type: "integer", description: "How many, up to 50." },
  }),
  tool("artist", "Everything about one artist: hours and plays by year, top songs (all time, or within one year), first and last play, the eras they led.", {
    name: { type: "string", description: "Artist name as the person would type it." },
    year: { type: ["integer", "null"], description: "Limit the top songs to this calendar year, or null for all time." },
  }),
  tool("song", "Everything about one song: plays by year, first and last play, the biggest day, how often it was played to the end.", {
    title: { type: "string" },
    artist: { type: ["string", "null"], description: "Helps pick the right song when titles repeat." },
  }),
  tool("search", "Find songs and artists whose names contain some words. Use when a name might be misspelled or partial.", {
    query: { type: "string" },
  }),
  tool("day", "Everything played on one date, in order, with times.", {
    date: { type: "string", description: "YYYY-MM-DD" },
  }),
  tool("habits", "When the person listens: hours by hour of day, by weekday and by month, for all time or one year.", {
    year: { type: ["integer", "null"] },
  }),
  tool("eras", "The person's listening eras (stretches when the same artists dominated), each with dates, lead artists and defining songs.", {}),
  tool("binges", "Songs played over and over within a season (school-year seasons), for one school year or the biggest binges ever.", {
    school_year: { type: ["integer", "null"], description: "The year the school year starts (Aug 1). Null for the biggest binges ever." },
  }),
  tool("friends", "Compare with friends on the site: taste match, shared artists and songs, what each friend plays most. Summaries only.", {
    friend: { type: ["string", "null"], description: "A friend's name, or null for everyone." },
  }),
];

function tool(name, description, properties) {
  if (name !== "friends") properties = { person: PERSON_FIELD, ...properties };
  return {
    name,
    description,
    strict: true,
    input_schema: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
  };
}

function cors(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim());
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function reply(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });
}

// A new question is a user message with text (tool results come back as user messages too).
function isNewQuestion(messages) {
  const last = messages[messages.length - 1];
  if (!last || last.role !== "user") return false;
  if (typeof last.content === "string") return true;
  return Array.isArray(last.content) && last.content.some(b => b && b.type === "text");
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = cors(origin, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return reply({ error: "Use POST." }, 405, headers);
    if (!(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).includes(origin)) return reply({ error: "This chat only works from the music site." }, 403, headers);

    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return reply({ error: "This conversation is too long. Start a new one." }, 413, headers);
    let body;
    try { body = JSON.parse(text); } catch { return reply({ error: "Bad request." }, 400, headers); }
    const { person, name, proof, messages } = body || {};

    // Who's asking: the proof is derived from the person's passcode, so only someone who unlocked the page has it.
    let proofs = {};
    try { proofs = JSON.parse(env.PROOFS || "{}"); } catch { /* misconfigured: everyone is rejected below */ }
    if (typeof person !== "string" || !proofs[person] || proofs[person] !== proof) {
      return reply({ error: "Please unlock your page again, then ask.", code: "auth" }, 401, headers);
    }
    if (!Array.isArray(messages) || !messages.length || messages.length > MAX_MESSAGES) {
      return reply({ error: "This conversation is too long. Start a new one.", code: "long" }, 400, headers);
    }

    // Daily cap, counted per new question (tool rounds are free).
    const cap = parseInt(env.DAILY_QUESTIONS || "30", 10);
    const day = new Date().toISOString().slice(0, 10);
    const key = `${person}:${day}`;
    let used = parseInt((await env.USAGE.get(key)) || "0", 10);
    if (isNewQuestion(messages)) {
      if (used >= cap) return reply({ error: `You've asked ${cap} questions today, which is the daily limit. Come back tomorrow.`, code: "cap" }, 429, headers);
      used += 1;
      await env.USAGE.put(key, String(used), { expirationTtl: 3 * 86400 });
    }

    if (!env.ANTHROPIC_API_KEY) return reply({ error: "The chat isn't set up yet (the site owner needs to add the API key).", code: "setup" }, 503, headers);
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY.trim() });
    try {
      const response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: [
          { type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } },
          { type: "text", text: `The person's name is ${String(name || person).slice(0, 40)}. Today is ${day}.` },
        ],
        tools,
        messages,
      });
      return reply({
        content: response.content,
        stop_reason: response.stop_reason,
        stop_details: response.stop_details ?? null,
        remaining: Math.max(0, cap - used),
      }, 200, headers);
    } catch (error) {
      if (error instanceof Anthropic.RateLimitError) return reply({ error: "Claude is busy right now. Try again in a minute.", code: "busy" }, 429, headers);
      if (error instanceof Anthropic.BadRequestError) { console.log("bad request", error.message); return reply({ error: "That conversation couldn't be sent. Start a new one.", code: "bad" }, 400, headers); }
      if (error instanceof Anthropic.AuthenticationError) { console.log("auth error", error.status, error.message); return reply({ error: "The chat's API key was rejected. The site owner needs to check it.", code: "key" }, 503, headers); }
      if (error instanceof Anthropic.PermissionDeniedError) { console.log("permission", error.message); return reply({ error: "The chat's API key can't use this model yet. The site owner needs to check the account.", code: "key" }, 503, headers); }
      if (error instanceof Anthropic.APIError) { console.log("api error", error.status, error.message); return reply({ error: `Claude had a problem (${error.status}). Try again.`, code: "api" }, 502, headers); }
      console.log("unexpected", error && error.message);
      return reply({ error: "Couldn't reach Claude. Try again.", code: "net" }, 502, headers);
    }
  },
};
