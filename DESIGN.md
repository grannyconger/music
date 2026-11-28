---
name: Listening History
description: Friends' Spotify listening histories, each laid out as a concert tour program, one year per opening.
colors:
  program-ink: "#151515"
  cherry: "#e0234e"
  cherry-ink: "#c4173f"
  paper: "#ffffff"
  paper-shade: "#f2f2f0"
  band: "#eeebe5"
  band-grid: "#d9d5ce"
  band-shade: "#e2dfd8"
  night-band: "#22201f"
  ink-secondary: "#55524e"
  ink-muted: "#6f6b66"
  friend-grey: "#8b8782"
  grid-line: "#e6e4e0"
  axis-line: "#c7c3bd"
  podcast-orange: "#e0662e"
  audiobook-green: "#1f9a6c"
  heat-0: "#f4f2ef"
  heat-1: "#f8d3dc"
  heat-2: "#f2a5b7"
  heat-3: "#ea6f8d"
  heat-4: "#e0234e"
  heat-5: "#a8122f"
  heat-6: "#5e0718"
  night-page: "#141313"
  night-paper-shade: "#1e1c1c"
  night-surface: "#232121"
  night-ink: "#f3f1ee"
  night-ink-secondary: "#c9c4be"
  night-ink-muted: "#a09a93"
  night-cherry: "#ff4a6e"
  night-cherry-ink: "#ff7591"
  night-masthead-rule: "#3a3736"
  night-grid-line: "#2e2b2a"
  night-axis-line: "#4a4644"
  night-podcast-orange: "#ef8a55"
  night-audiobook-green: "#3dbb8a"
  night-heat-1: "#3d1a22"
  night-heat-3: "#a3243f"
  night-heat-5: "#ff6f8d"
  night-heat-6: "#ffc2cf"
typography:
  year-numeral:
    fontFamily: "Archivo, Atkinson Hyperlegible Next, sans-serif"
    fontSize: "clamp(96px, 15vw, 200px)"
    fontWeight: 900
    fontStretch: "62%"
    lineHeight: 0.8
    fontFeature: "tnum"
  display:
    fontFamily: "Archivo, Atkinson Hyperlegible Next, sans-serif"
    fontSize: "clamp(44px, 7vw, 96px)"
    fontWeight: 900
    fontStretch: "72%"
    lineHeight: 0.98
  headline:
    fontFamily: "Archivo, Atkinson Hyperlegible Next, sans-serif"
    fontSize: "clamp(40px, 5vw, 64px)"
    fontWeight: 900
    fontStretch: "72%"
    lineHeight: 1.12
  band-headline:
    fontFamily: "Archivo, Atkinson Hyperlegible Next, sans-serif"
    fontSize: "clamp(30px, 3.4vw, 48px)"
    fontWeight: 900
    fontStretch: "72%"
    lineHeight: 1
    textTransform: "uppercase"
  title:
    fontFamily: "Archivo, Atkinson Hyperlegible Next, sans-serif"
    fontSize: "clamp(28px, 3vw, 36px)"
    fontWeight: 900
    fontStretch: "72%"
    lineHeight: 1.12
  display-label:
    fontFamily: "Archivo, Atkinson Hyperlegible Next, sans-serif"
    fontSize: "24px"
    fontWeight: 900
    fontStretch: "72%"
    lineHeight: 1.1
  subhead:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 800
    lineHeight: 1.12
  lede:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: 1.55
  ui:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.55
  caption:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.35
  micro:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.3
  number:
    fontFamily: "Archivo, Atkinson Hyperlegible Next, sans-serif"
    fontSize: "32px"
    fontWeight: 900
    fontStretch: "72%"
    lineHeight: 1
rounded:
  none: "0px"
  full: "9999px"
spacing:
  row: "8px"
  tight: "14px"
  gutter: "24px"
  section: "48px"
  wide: "64px"
  chapter: "96px"
components:
  masthead:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.program-ink}"
    padding: "14px 24px"
  masthead-brand:
    textColor: "{colors.program-ink}"
    typography: "{typography.display-label}"
  nav-link:
    textColor: "{colors.ink-secondary}"
    typography: "{typography.ui}"
    padding: "6px 0"
  nav-link-active:
    textColor: "{colors.program-ink}"
  button-primary:
    backgroundColor: "{colors.program-ink}"
    textColor: "{colors.paper}"
    typography: "{typography.ui}"
    rounded: "{rounded.none}"
    padding: "10px 18px"
  year-band:
    backgroundColor: "{colors.cherry}"
    textColor: "{colors.paper}"
    typography: "{typography.band-headline}"
    padding: "26px 32px 30px"
  year-plate:
    backgroundColor: "{colors.program-ink}"
    textColor: "{colors.paper}"
    typography: "{typography.year-numeral}"
  award-band:
    backgroundColor: "{colors.cherry}"
    textColor: "{colors.paper}"
    typography: "{typography.display-label}"
  play-button:
    textColor: "{colors.program-ink}"
    rounded: "{rounded.full}"
    size: "40px"
  player-dock:
    backgroundColor: "{colors.program-ink}"
    padding: "8px"
    height: "96px"
---

# Design System: Listening History

## Overview

**Creative North Star: "The Tour Program"**

The site reads like the glossy program you buy at a big concert, one opening per year. White program paper, black ink, and one spot ink, Cherry. Each year opens on a full-width photo of that year's top artist with the year numeral on a black plate in its corner, then a cherry band carrying the year's headline and its one-sentence story. Below that, the artist portraits and the year's superlatives. Photos and album covers carry most of the color; Cherry is the only chrome color besides ink.

Density is generous. Sections breathe on a 96px chapter rhythm, body type is 18px, and nothing is boxed. Separation comes from space, black rules and the cherry band. Depth appears only when something is picked up. Motion is one quick ease-out (cubic-bezier(.2, .8, .2, 1)) and stops.

The world rejects the streaming-app default: no Wrapped-style gradients, no black-and-green app look, no dashboard stat tiles, no cards or bordered boxes.

**Key Characteristics:**
- White program paper, black ink and rules, Cherry for bands, highlights and the active state.
- Archivo at weight 900, condensed (font-stretch 62% to 75%), for years, headings and labels; Atkinson Hyperlegible Next for everything read.
- Big photos: year openings and superlative panels run artist photos large (1000px source images).
- Plates and bands: the year numeral and winners' names sit on black plates; headlines and award names sit on cherry bands.
- A warm near-black night edition for dark mode, with Cherry brightened.

## Colors

Black and white program paper with one spot ink. Photos supply everything else.

### Primary
- **Program Ink** (program-ink): body text, headings, rules, primary buttons, the year and name plates, the player dock, the music series in charts.

### Secondary
- **Cherry** (cherry): the year band, award bands on superlatives, the active tab underline, focus rings, link underlines, selection, the playing ring, the viewer's own bar in rankings. White text on it.
- **Cherry Ink** (cherry-ink): Cherry as text on white, such as "Now playing" lines, partial-year marks and table highlights.

### Tertiary
- **Podcast Orange** and **Audiobook Green**: chart series only. Music is ink.

### Neutral
- **Paper**, **Paper Shade**, **Ink Secondary**, **Ink Muted**, **Grid Line**, **Axis Line** as before. **Friend Grey** (friend-grey) marks the other person in mirrored bars.
- **Heat 0 to 6**: paper to Cherry to deep wine, for heatmaps only.

### Named Rules
**The One Spot Ink Rule.** Ink and Cherry are the only chrome colors. Every other color comes from a photo, a cover, or a chart series that names one kind of listening.

**The Band Carries the Headline Rule.** A cherry band holds the one headline that matters on a spread or panel. Never more than one band per year opening.

**The Night Edition Rule.** Dark mode is warm near-black (night-page), never pure black and never paired with green. Cherry brightens to Night Cherry.

**The Shade Carries Data Rule.** Light-to-dark shading appears only where it encodes a quantity.

## Typography

**Display Font:** Archivo, weight 900, condensed with font-stretch (62% for year numerals and names on plates, 72% for headings, 75% for award labels)
**Body Font:** Atkinson Hyperlegible Next

**Character:** A heavy condensed grotesk, the type of concert programs and tour posters, for years, headings and labels, against a highly legible sans for everything a visitor reads. Uppercase only on bands and plates; page and section headings stay in sentence case.

### Hierarchy
- **Year Numeral** (900, 62%, clamp(96px, 15vw, 200px), 0.8, tabular): on the black plate at the bottom left of each year photo. Hidden from screen readers.
- **Display** (900, 72%, clamp(44px, 7vw, 96px)): the Story cover title.
- **Headline** (900, 72%, clamp(40px, 5vw, 64px)): page titles.
- **Band Headline** (900, 72%, uppercase, clamp(30px, 3.4vw, 48px), 1.0): the year's headline on the cherry band.
- **Title** (900, 72%, clamp(28px, 3vw, 36px)): section headings.
- **Display Label** (900, 72% to 75%, 22px to 26px): superlative names, column heads, award bands, the masthead brand (uppercase).
- **Number** (900, 72%, 32px): mid-size figures such as the longest streak and big counters on phones.
- **Subhead** (Atkinson 800, 20px), **Lede** (Atkinson 400, 20px), **Body** (18px), **UI** (17px 600), **Caption** (15px), **Micro** (13px: chart axis labels, weekday letters, tiny notes only).

The scale has exactly these steps: fixed 13, 15, 17, 18, 20, 24 and 32px, and fluid Year, Display, Headline, Band Headline and Title. New text uses one of them.

### Named Rules
**The Display Stamps, Sans Speaks Rule.** Archivo is for years, headings, rank numbers, labels and names on plates. Sentences, captions and controls are always Atkinson.

**The Numbers Line Up Rule.** Years, ranks, hours and table figures use tabular numerals.

## Layout

A single centered column, 1200px wide, with 24px side padding (16px under 900px). Page sections stack on a 96px chapter rhythm.

The year opening is the signature layout: a full-width photo (clamp(300px, 44vw, 560px) tall, cropped at 28% from the top) with the year plate in its bottom-left corner, then the cherry band (headline left, lede right, 56px below it), then a three-track grid (1.15fr, 2px ink rule, 1fr) of portraits and superlatives, then the year's top songs behind a 6px ink rule. Under 960px everything stacks and the band's two parts stack too. Under 600px the photo and band run edge to edge (300px photo).

The masthead is a sticky white band with a 1px ink rule under it, holding the uppercase brand, tabs (active tab underlined in Cherry) and search.

## Elevation & Depth

Flat at rest, except superlative panels, which sit as printed photos with a soft shadow. One lift value means "picked up": covers on hover, the playing item, floating layers.

### Shadow Vocabulary
- **Lift** (`0 2px 6px rgba(21, 21, 21, .08), 0 18px 40px rgba(21, 21, 21, .16)`; night `0 18px 40px rgba(0, 0, 0, .5)`).
- **Panel** (`0 2px 6px rgba(21, 21, 21, .12), 0 14px 30px rgba(21, 21, 21, .14)`): superlative photo panels.
- **Playing Ring** (`var(--lift), 0 0 0 4px var(--cherry)`).

### Named Rules
**The Picked Up Rule.** Shadows appear only when something is lifted, floats above the page, or is a printed photo panel.

## Shapes

Square corners everywhere (0px). The only round shapes are functional: play buttons, round artist art in some lists, and the toggle switch. Portraits are 4:5, covers 1:1, superlative panels 4:5. Photos are never framed or outlined.

Lines are ink (Cherry only for the active tab underline and focus): 2px for the spread divider, 6px over the songs block, 3px under table headers, 1px under the masthead.

Sections take turns between the white page and a full-width warm **Band** (#eeebe5, night #22201f), running edge to edge, 64px above and 72px below the content. Every Story year sits on the band. Inside a band, Grid Line and Paper Shade darken one step (#d9d5ce, #e2dfd8) so tracks and placeholders still show.

### Named Rules
**The Section Band Rule.** Owner's request (2026-11-28): neighboring sections must not share the same white. Bands are full width, never boxed, and alternate with white.

**The No Box Rule.** No element is enclosed on all four sides by a border. Separation is space, a grid, a black rule or a band.

## Components

### Buttons
Quiet and confident: square ink display types or plain words.
- **Shape:** square (0px).
- **Primary:** Program Ink fill, white UI text, 10px by 18px. On night pages the fill is Night Ink and the text Night Page.
- **Hover / Focus:** a 4px cherry bar presses up from the bottom edge (Cherry Press). Focus everywhere is a 3px cherry outline with 3px offset.
- **Text button:** no fill, ink text, 8px vertical padding; hover adds a 2px cherry underline offset 4px.
- **Playlist actions:** a line of text buttons above a list, 16px weight 700, resting on a 2px cherry underline that thickens to 4px on hover.
- **Disabled:** 55% opacity.

### Play Button
- **Style:** a 40px circle with a 2px Axis Line ring and a ink play triangle.
- **Hover:** fills Cherry with Ink icon and loses the ring (150ms).
- **On covers:** a 44px cherry badge sits 10px in from the bottom right corner, hidden until hover or focus, when it rises 6px into place; on touch devices it is always shown.

### Navigation
- **Masthead:** sticky Program Ink band; brand in display type Cherry at 22px (18px under 900px).
- **Tabs:** UI type in Masthead Muted with 6px vertical padding; hover turns white; the active tab is white with a 3px cherry underline.
- **Year picker:** a row of plain year words in Ink Secondary; the current year is ink, weight 800, with a 3px cherry underline. No pills. On Patterns it sits in a sticky year bar under the masthead (page ground, 3px cherry line below) so it stays usable down the page; under 900px the bar becomes a "Year shown" select.
- **Page turn:** previous and next years at the foot of a spread, a drawn cherry arrow beside a headline-size display year; hover nudges the arrow 4px. The Binges school-year page uses the same pattern at the top (left goes back in time, right goes forward, arrow keys too).
- **Back link:** song and artist pages open with a cherry drawn arrow and "Back" (ink, 800) that returns to the previous screen; with no history it reads "All songs and artists". A Binges school-year page opens with the same arrow and "All school years", back to the cover table.

### Eras stack
- Each era is a book lying flat in a stack, newest on top, so every title reads left to right. The stack rests on a 14px cherry board. (It replaced the upright shelf with vertical titles, which the owner found unreadable on 2026-11-27.)
- Each book is a ink band (Ink, every other one Friend Grey) with a 5px darker bottom edge. Its thickness follows the era's length (58px to 120px) and its width follows its hours (62% to 100%). Books are nudged 0px to 20px sideways so the pile looks hand-stacked.
- Inside a book: the defining cover (thickness minus 16px, up to 96px), the era's artists (no "The", no "era") in display type Cherry at 17px to 22px over up to two lines, and the years in pale blue-white (`#dfe4f6`) at 15px, right aligned.
- The open era's book slides out 28px (16px on phones) with the Lift and a cherry outline on its cover. Hover slides a book 10px. Its page opens directly below.

### Sub-era timeline (Binges school year)
- A 96px band across Aug 1 to Jul 31 on a paper ground. Each sub-era is a ink block positioned by its dates, alternating Ink and Friend Grey so neighbours read apart, carrying its top song's 64px cover (narrow blocks shrink the cover to fit). A 6px ink rule runs under the band with month ticks below it.
- Names and dates sit below the month row, each at its sub-era's start date: artists in display type ink at 16px, dates at 14px, up to 280px wide and wrapping. A 2px cherry leader runs from the ink rule down to each label, so every name marks a date. When two labels would collide, the later one drops a row (58px).
- Names are never cut off.
- Under 900px the band turns vertical at true scale (1100px tall, no gaps), with month ticks down a 6px cherry axis on the left and each sub-era's cover, name and dates inside its block.

### Filters window
- A modal dialog at 90vw by 90vh with an 8px cherry top edge, the page dimmed behind it. A sticky header holds the title and a plain drawn X. It closes with the X, Escape, or a click on the dimmed area outside the window.

### Inputs / Fields
- **Search (on the masthead):** white field, no border, square, 9px by 12px; focus is a 3px cherry outline flush to the edge.
- **Page inputs:** no border, a 2px Axis Line underline; focus swaps to a 3px cherry underline. The passcode field is the same at 20px, with a 3px ink underline that turns into a 4px cherry one on focus. Checkboxes and sliders take ink as their accent color.
- **Switch:** a 40px by 22px pill track in Axis Line that turns ink when on, with a white knob.

### Superlative
The Story year's superlative row. A 112px square cover, then the display label (Most played, Most on repeat, Album of the year, Best newcomer) in ink, the winner in Superlative Title, a caption line of artist and detail, and a play button at the end. Rows are separated by 2px ink rules with 18px vertical padding; the last row has no rule.

### Portrait Grid
Artist photos in 4:5, no frame, Paper Shade behind any missing photo (with display initials). Caption below: name in 800 (clamped to two lines), hours or detail in Ink Secondary. Hovering a portrait raises its saturation slightly; it does not move.

### Cover Row
The first songs of a list shown as big 1:1 covers in a 4-column grid (3 in eras, 2 on phones), each a play button. Hover lifts the cover 4px with the Lift shadow and reveals the cherry play badge. Title (800, one line) and artist caption below.

### Rank List
Rows with a display rank number in ink (28px column), small square art, song and artist, and the value pushed to the right in Ink Secondary tabular numerals. Can flow into two columns of five.

### Page Forms
Every section owns one list form, so no two pages read as the same run of rows. The generic Rank List survives only on artist pages and What's hidden.
- **Story: Spread.** Year numeral, portrait grid, cherry gutter, superlatives (above).
- **Eras: Contents page.** The pulled volume opens on a frontispiece: one big cover beside "The song of the era" in Cherry Ink display and the title in ink display type, closed by a 6px ink rule. Under it the songs run like a book's contents: display number, title (800) with the artist in Ink Secondary, a 3px dotted cherry leader, then the count set in ink display type where a page number would be, and a play control. Under 600px the leader drops out and the artist wraps under the title.
- **Rediscover: Lifelines.** Each forgotten song is a row of 72px cover, title and a line of years. Each year shows a ink dot sized by that year's plays (7px to 24px). The peak year is ringed in cherry, and years it sat out show as 4px Axis Line ticks. Years since the last play are a 3px dashed cherry line, ended by a Cherry Ink display "Quiet 2 years". A year axis in 2-digit years sits above the list on a 3px ink rule. Deep cuts are dealt as a hand of covers, 6 across, some tipped plus or minus 1.5deg, and they straighten when lifted. "Same week in past years" is a sideways strip of year columns, each under a 6px ink rule with a 34px display year, one lead cover and two small ones.
- **Binges: Repeat counter.** Covers stamped with a display play count ("×51", with the × in Cherry Ink) on a page-colored notch at the bottom-left corner. The biggest binge takes a 2×2 spot with a 56px to 96px count. Season columns use tallies, where the count is the headline (32px to 40px slab, right aligned) before a small cover and the song.
- **Connections: Route map.** A 6px cherry line runs down the path. Each artist is a 72px round stop, ringed in page color so it sits on the line, with its name in ink display type. Songs hang off the line on 3px dotted cherry spurs. Bridge artists are spans: a 132px round bridge artist on a 6px cherry line between two 56px round "bank" artists.
- **Patterns: Meters.** Lists here are measured. A bar in the series color (ink music, orange podcasts, green audiobooks) sits on an Axis Line baseline, with the value in ink display type. The play-to-the-end vs skip lists add a 3px cherry mark at 50%. Songs on repeat draw one 10px ink square per play in the streak, up to 40, then a Cherry Ink "+".
- **Friends: Signatures page.**
  - Shared artists and songs are mirrored bars: you on the left (Series ink), your friend on the right (Friend Grey), the artist or song in the middle, and the hours or plays in display type at the outer ends, under a "You / Name" head on a 3px ink rule. On phones the name goes on top and the two bars sit side by side under it.
  - "Who found them first" is a race: a 6px Grid Line track from the shared start date to today. A ink dot marks the first play, a ink-ringed dot the second, and a cherry bar spans the head start. Dates sit under the dots and flip inward at the edges.
  - A friend's last 30 days is a wall of covers, the top one 2×2.
  - "Into lately, not shared" is two columns of 56px round photos, each with the artist (800), recent hours over weeks in ink display type, and a Cherry Ink tag saying how much the other person played them.
  - The club's top artists are ranked by each person's share of their own listening, averaged, so a long history can't outvote a short one. Each bar's length is relative to the top artist, with one segment per person (alternating Ink and Friend Grey, 3px gaps). A caption under the bar gives each person's share and hours, keyed by small squares in the same colors.
- **Friends > Everyone: Scoreboard.** This is the Friends landing tab when three or more people are live, with a year picker (All time plus each year).
  - Superlatives are photo panels, four across (two on phones): a 4:5 photo from the winner's own music (their top artist for the period, or their most repeated song's cover; never the same photo twice on the page), the award on a cherry band near the top, the winner's name in uppercase 62% display type on a black plate at the bottom left, and a one-line caption under the panel. Panels sit with a soft shadow, alternate panels tilt about 1 degree, and they straighten and lift 6px on hover (none with reduced motion).
  - The standings are ranked boards, one per stat, three across: a display title on a 3px ink rule, a short note, and rows of display rank, name and display value over an 8px bar on Grid Line. The leader's bar is Series ink, the others Seq 3, and the viewer's row is "You" with a cherry bar.
  - A * in Cherry Ink marks a year the history only partly covers.
- **Explore: Index.** The sortable table stays the site's reference index.

### Now Playing State
When a song plays, every place it appears on the page gets the Playing Ring (lift plus 4px cherry ring, raised 3px), its play control fills cherry, and a display "Now playing" line in Cherry Ink is appended to its caption.

### Player Dock
A ink dock fixed 16px above the bottom edge, up to 720px wide, with a 4px cherry top rule and the Lift shadow, holding the 80px Spotify embed and a close icon. It rises 24px into place over 350ms.

## Do's and Don'ts

### Do:
- **Do** open each year as a spread: display year numeral, 4:5 portrait grid, 6px cherry gutter, superlatives column.
- **Do** let album covers and artist photos carry the color, framed by ink and cherry.
- **Do** separate with space and single ink rules (2px between rows, 3px for active underlines, 6px between major parts).
- **Do** use the Lift shadow only for hover, the playing item, and floating layers.
- **Do** move with cubic-bezier(.2, .8, .2, 1) at 150ms to 350ms, and drop all motion under prefers-reduced-motion.
- **Do** keep every corner square except the round play controls and toggle.
- **Do** use Cherry Ink, not Cherry, for any cherry text on white.

### Don't:
- **Don't** use gradients as color (the only linear-gradient is a solid cherry bar drawn under page titles).
- **Don't** build a black-and-green app look; the night edition is ink.
- **Don't** make dashboard stat tiles; numbers go in sentences, captions and right-aligned list values.
- **Don't** enclose content in cards or four-sided bordered boxes.
- **Don't** add pills, tags or chips; pickers are plain words with a cherry underline.
- **Don't** set sentences, captions or controls in the slab, or track the slab.
- **Don't** introduce a third chrome color; extra hues are reserved for chart series that each name one kind of listening.
