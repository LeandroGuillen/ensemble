# Ensemble user guide

A short tour of the concepts in Ensemble and how they fit together. For the
exact on-disk file format, see [data-format.md](data-format.md). To build from
source, see [development.md](development.md).

Ensemble keeps everything in one project folder of plain Markdown and JSON files
on your own disk. Nothing is stored on a server, and you can open the same files
in Obsidian or any text editor.

## Projects

A **project** is a folder you open in Ensemble. On first open, Ensemble creates
the folders it needs and a small `ensemble.json` that holds your categories,
tags, books, settings and pinboards. You can keep several projects and switch
between them.

To explore before writing anything, open the bundled
[demo project](../examples/demo-project/) (The Lantern Coast). Opened from a git
checkout, it opens as a writable copy in Ensemble's user data folder, so the
checkout stays unchanged.

## Navigation

The sidebar shelf starts with your project (**The World**), followed by your books
grouped by series. Select a book or the world, then use the tabs above the page:
People, Places, Houses, Knowledge and Timeline, plus Plan in a book. The tabs,
**Search** and **Filter** keep their place wherever you are. Your current tab stays
selected when you move between books or to The World, where possible. **More** holds the remaining pages.
With many series, fold them by their names; the open book stays visible.
**Edit book** on the open book's card changes its title, cover, status, plan file
and the rest, from any page.
The gear at the bottom of the sidebar opens Settings, Theme and skin, Keyboard
shortcuts and Switch project.
The sentence after the tabs names what you are looking at and where,
such as **Everyone in Tidebreak** or **The plan of Tidebreak**. Both underlined
words open menus: the first changes the page, the second changes the book or
The World. When a filter is on, **×** clears it.
The strip along the bottom of the window shows every chapter of every book as a bar;
its height is how many people the chapter names. Select a character, place or
house to highlight the chapters that mention it and step through them with
**Follow**. Use the small button to fold the strip to a line; the choice is
remembered on this computer.

Choose **Zoom out** on the strip to see who appears across the whole saga.
Select a name to show its side panel, or select a chapter mark to open that
chapter. Use **Filter** to narrow the rows. Choose **Zoom in** to return to
your page. Escape does the same when nothing else is open. In a book's plan,
the first Escape leaves the text and the next one zooms out.

In Settings → Appearance, choose **Navigation layout** to switch between the
shelf and the classic sidebar. This choice is saved on this computer.

### Filter and side panel

In the shelf layout, use **Filter** at the top right to narrow the view by
people, or type in its box to find records by name or text: it searches what the
page shows (people, places, houses, notes, timeline entries, casts or prompts), so
pages have no search box of their own. The filter stays on as you change pages.
The button counts active filters.
In a book, the current book sets the scope. **Clear** restores the full view.
**Save this filter** keeps the current filter as a chip: click it to apply it and
again to clear it. Its **⋯** menu renames, updates or deletes it.
On Places, it also filters the map by place type and image.
Houses show matches only: a House matches by its own text or through a member. Plan chapters, timeline entries and map pins that
fall outside the filter are dimmed and can still be opened.

**Pin** (in the filter's corner) keeps the filter open at the right of the lists,
the world map and the Timeline. A selected record then slides over it and leaves a
shaded strip: click the strip, or press Escape, to get back to the filter.
**Unpin** folds it into its button again. A book's plan, the edit pages and windows
narrower than 1100 pixels have no room for it, so there it opens from the button.

Click a person or House card to open its side panel. The panel stays open as
you switch tabs and books. Use the arrows to step through the current list or
**Full page** to open the record for editing. Double-click a card or use its keyboard edit action to open the edit page. Press Escape to close the panel when
focus is outside the editor and other controls using that key, or click an empty
space between or below the cards.

On a book plan, click a name beneath the open chapter’s heading to see that
person’s details. Use **+n** to reveal additional names.

## People: Characters, Lore and drafts

The row above the cards holds the view (gallery, grid, details, list, prompts), the
sort order, grouping, character style and card size. Those that do not fit the window
are under **More**.

- **Characters** are your main cast: full profiles with a category, tags,
  books, portraits and a Markdown description.
- **Lore figures** are background people — founders, ancestors, legends. They
  are name-only records and are labelled *Lore* in pickers, so they never crowd
  out your active cast.
- **Drafts** are unfinished characters in the Drawer. A draft can have empty
  fields and is hidden from the main lists, casts, pinboards and counts. When
  it's ready, promote it to a Character or a Lore figure; the promotion keeps
  everything you wrote.

Every character has a stable **id** stored in its file, so links and references
survive a rename or a move.

**Duplicate** makes a near-copy — a sibling, a variant, a template. Use the
Duplicate button on a character's page, the copy icon on a card in the grid or
list view, or *Duplicate character…* in the command palette. The copy is named
*Name (copy)*, then *(copy 2)*…, gets its own id, and opens with the name ready
to edit. It keeps the description, category, tags, books (with their
per-book pages and overrides) and gets its own copies of every portrait.
Aliases are left on the original so existing alias links keep resolving to it;
the copy name also avoids aliases already used by characters, Lore, drafts, locations
and Houses. House membership, casts, pinboards, plot threads and book PoV are not copied.
A draft is copied into the Drawer and a Lore figure stays Lore.

**Aliases** (a.k.a. names) attach alternate names to a character so search and
`[[wikilinks]]` can find them.

## Portraits and character styles

A project can define several **character styles** (for example *Default*,
*Realistic*, *Pixel*), each with its own portrait per character. The default
style is used on pinboards and casts. With more than one style, the character
list offers a style switcher; with one, it stays out of your way.

## Books and per-book overrides

Group your work into **books**, each with a cover, a status, a plan file and a
manuscript folder. Characters can appear in several books, and you can override
a character **per book**:

- a **book page** gives the character their own description for that book;
- per-book **category**, **tags** and **portrait** overrides change how they
  look in that book without altering their main profile.

The open book's card in the sidebar shows its cover, status and drafted chapter
progress, and **Edit book** opens its details. In the classic sidebar, the last book
you opened appears on a card above the Story section, and **Edit book…** is on the
book's page.

In the classic sidebar, the Characters toolbar has a button with that book's
code next to **Filters**: click it to show only the characters in the current
book, and again to show everyone.

**Search** (Ctrl+P or `/`) also looks inside every book's plan, the open book's
first. Type words, a chapter code such as `2180`, a character with `@name`, or a
marker such as `!todo`, `!ojo` or `!oculto`; pick a result to open the plan at that
line. On a plan, **Ctrl+J** opens the same box for that plan only.

On a book's plan screen, **Link characters** previews links for exact-case,
whole-word character names and aliases in that plan. Confirm to add them as one
undoable edit; Ctrl/Cmd+Z in the editor restores the original text. Shared names,
shortened names, common English/Spanish words, and names shared with locations or
Houses stay unchanged in a separate review report. Each report entry shows its
chapter, line, text and candidate characters; click its line to jump there.
Headings, PoV/date lines, code, existing links and hidden/marker content are
preserved. The report clears when the plan changes; scan again to refresh it.

## Houses

**Houses** are families and dynasties: a crest, motto, colors, a seat (a
location), an ordered list of reigns with joint heads, and a Markdown history.
Characters belong to one or more Houses across your world's history.

## Knowledge

**Knowledge** is a home for worldbuilding that is not a person, place or House:
magic systems, technology, religions, factions, languages, creatures and more.
Every plain `.md` file inside the Knowledge folder (`worldbuilding/` by default,
changeable in Settings → General) appears as a note as it is — Ensemble never
adds frontmatter, IDs or timestamps when you browse or edit text.

The first folder inside `worldbuilding/` sets a note's **type** (for example,
`magic/wick-binding.md` has type *Magic*; files at the root have type *Other*),
and deeper subfolders show as a compact path. Search by name or text, group by
type or A to Z, and fold type sections when there are more than eight. Open any
note to edit its Markdown with `[[wikilinks]]`, move it to another type, or
link it to **Books** so it appears when you scope the workspace to those books.
Deleting a note moves only that Markdown file to your system Trash (with a
15-second Undo) and leaves its folder untouched.

## World map

The **World map** (the Places tab) answers "what is near what?".
Double-click an empty spot to add a place right there: the popover lists
locations not yet on this map (filter them with the type icons or by typing a
name), and typing a new name offers **Create "…" here**. Right-click an empty
spot for **New location here…**. The toolbar's **New location** button (or N)
opens the same list, then you click the map to place your pick. **Manage
Locations** chooses which types join the map automatically. Drag pins to move them, drag the
background to pan, and scroll to zoom. Clicking a pin opens the location.
The panel shows the place's name, books and description, and saves as you type: click its
type, its books or its picture to change them. The **⋯** menu adds a picture or another
name and deletes the place; **Map settings**, at the bottom, holds its icon, area and
the map it leads to.
**Draw roads** connects pins: click one, then another; clicking a connected
pair again removes the road. Click a road to give it a label such as "Coast
road, 3 days". Enter, Tab, clicking the background (including starting a pan),
or selecting another road saves the label. Escape also saves the label and closes
the Road panel, even while typing. Removing a road saves its label first, so
Undo restores the road with that label. Every change is saved to `world-map.md`
right away, and Ctrl+Z and Ctrl+Shift+Z undo and redo. Focused pins move with the arrow keys (Shift for
bigger steps); Delete takes them off the map. In a read-only project you can look
around and open places, but not change the map.

One map is enough for most worlds. For something apart, such as the floor plan of a
castle, choose **New map…** in the gear menu; a list to switch maps then appears in the toolbar.

### Drawn maps

A map's background can be a picture, or a **drawn map** (`.inkmap.json`, added from the
gear menu like a picture). Ensemble draws it in ink at every zoom, so one map holds the
whole world, a country, and the streets of a city: keep scrolling in, or use the row of
places at the top to fly there. Double-clicking a city that has a plan flies to it.

Locations that the drawing knows by name or alias are offered as **Place them**, which
puts them all in their spot at once (Ctrl+Z takes them off again). Small places appear as you
zoom in, and where pins would pile up the more important one shows. The gear menu
turns mountains, borders, roads, railways and the places that have no location on or off.

To change the drawing, replace the file from the same menu. Pins stay where they are.

## Casts and pinboards

A **cast** groups characters together — for example "The Lighthouse Crew" — with
its own description. Each cast has a **pinboard**: a graph where characters are
pins joined by labelled, coloured connections. Pinboards are stored in
`ensemble.json` and are a quick way to map relationships at a glance.

## Prompts

**Prompts** is a repository for image and text prompts. Each prompt is a
Markdown file under the prompts folder (`prompts/` by default, changeable in
Settings → General), organized in any subfolders you like. A file can hold
several **variants** (one per `##` heading), each with a prompt, an optional
negative prompt, notes and the images it produced. Link a prompt to characters
and locations from its editor; the character page lists the prompts linked to
it, and the Characters page's **Prompts** view (also reached from **By
character** on the Prompts page) shows each character's prompts, with the usual
filters and sorting plus a Prompts with/without filter. Search matches the prompt text itself, so "pointy ears" finds every elf.

Prompts that used to live in a character's frontmatter (`prompts:`) are moved
automatically into `prompts/characters/<name>.md`, linked to that character.

## Plot boards

A **plot board** lays your plot out as a grid: threads across the top, rows down
the side, and a cell of notes for each. Move between cells with the keyboard.
Plot boards are Markdown files (`*.pinboard.md`) saved anywhere in your project
(except hidden folders, whose names start with a dot), so they travel with your files and diff cleanly in Git.

## Timeline

The **Timeline** page (The World → Timeline) shows your world's history in two views,
both using the project's own calendar (Settings → Timeline: month names and lengths,
a name and a year suffix such as *CR*). Dates are written `322`, `322-03` (a month),
`322-03-09` (a day) or `c. 322` (approximate); ranges use `→`.

- **Chronicle**: one stream of dated entries grouped by era. You write events in
  `chronicle.md` (add them with **Add entry** or **Quick add**, for example
  `322-03 The blackout @Vellhaven +Mara`). Births and deaths (a character's
  **Born**/**Died**), House reigns with **From**/**To** dates and the span of each
  book's dated chapters appear automatically as dashed *derived* entries. Select an
  entry to see how old everyone involved was at the time.
- **Lifelines**: one line per character from birth to death, grouped by House and
  coloured by where they lived (the character's **Lived at** list), with House reigns,
  chronicle events joining the people involved, and book bands. Hover to read
  everyone's age; click to pin a year and see who was alive, where, and who ruled.
  The overview at the bottom marks when each book happens: click a book to zoom to it.
  Open a book from here to keep only its characters and their events.

Timeline reopens on the view you last used, and Lifelines keeps its range, zoom,
pinned date, color and grouping.

In a book, **Timeline** has two views: **Chapters** and **Lifelines** (that book's
characters only). **Chapters** lays out the chapters by their `When:` dates,
in PoV or place lanes. Switch to **Reading order** to see flashbacks. Continuity
checks flag anyone who is in two places at once (from the chapters' `Lugar:` lines
and linked characters), a PoV who isn't born yet or has died, chapters that step
back in time, and chapters without a date. Edit a chapter's date there and it is
written back to the plan.

## Hierarchies

Open **Hierarchies** from The World → Houses, or search the Command Palette
by page or hierarchy name. Create a hierarchy for a pantheon, guild, or other
ranked group. The hierarchy selector lets you switch, rename, duplicate, or
delete a hierarchy. A duplicate has its own tiers, placements, and links.

Choose members from Characters, Lore figures, or both. Filter by tags,
categories, and books, or include and exclude individuals. Place members in tiers,
then drag their cards to change their tier or order. Cards can show a role and a
custom border color.

Connect a progenitor to a descendant with a hierarchy link. Use lateral links
for relationships such as allies or rivals. Both link types can carry a label and
color. A descendant without its own border color inherits the closest explicitly
colored progenitor's color. If there is no such progenitor, the tier or default
color applies.

Edits save immediately to `hierarchies.md`. Undo and Redo cover changes made in
the current session, including deleting a hierarchy. Ensemble remembers the
selected hierarchy on this device. You can browse hierarchies in a read-only project.

## Linking with wikilinks

Type `[[` in any description to link a character, location or House by name
(`[[Mara Vell]]` or `[[Mara Vell|the keeper]]`). Complete the name as you type,
and `Ctrl`/`Cmd` + click to open the target. A link to a name that doesn't exist
yet offers to create the record. The **Mentioned in** panel on each record lists
every place that links to it.

When you save a renamed character, location or House, Ensemble offers to update
inbound wiki links, showing the link count, affected files and a preview. Accepting
keeps custom labels and heading links. Choose **Keep links unchanged** to save the
new name without editing inbound links. **Add old name as alias** keeps the old
name available as a link target; aliases resolve only when no name or path matches
and they identify one record.
Link rewriting leaves code examples, image embeds and frontmatter references untouched.
If the new name is already another record's name or alias, Ensemble warns before
saving, naming that record and how many links to it would open the renamed record
instead (or stop resolving). **Cancel** saves nothing; **Rename anyway** saves as
before. Renaming to one of the record's own aliases does not warn.

If a draft has the same name as a published character, `[[Name]]` links to the
published character. Link the draft by its path instead, e.g.
`[[characters/@drafts/mara-vell/mara-vell]]` (the `[[` suggestion does this for you).

## External editing

Because everything is plain files, you can edit in Obsidian or any editor.
Ensemble watches the project folder and refreshes records when files change
outside the app. If you edit a file that Ensemble has unsaved changes for, it
asks whether to keep your version or reload from disk instead of silently
overwriting.

## Backups and deletes

- **Snapshots**: Settings → Backup creates a timestamped zip of the project and
  can restore it into a copy (the live project is never overwritten). Automatic
  snapshots can run before an update migrates your storage; they hold only the
  text files (Markdown, JSON) an update can rewrite, not images, and are kept
  to a limit you set. Linked folders (such as a shared character folder) are
  followed, except a link to a folder that contains the project and snapshot
  zips reached through a link (even renamed ones); these are listed as skipped.
- **Undoable deletes**: deleting a character, draft, Lore figure, location,
  House or cast stages it and offers **Undo** for 15 seconds, then moves it to
  your system Trash. Anything in `.ensemble-trash/` is staged for deletion, so
  exclude that folder from your own backups or exports.
- **Deleting a book** removes it from every character (including its per-book
  category, tags and pictures), location and House reign, and moves the
  characters' notes for that book (`<slug>.<code>.md`) to your system Trash,
  so a new book with the same code starts with no notes.
- **Deleting a tag or category** (Settings) first tells you how many characters
  use it. A deleted tag is removed from every character's tags and per-book
  tags; a deleted category is removed from per-book categories (that book then
  uses the character's main category). A character still naming a deleted tag
  or category in a per-book override has it dropped the next time it is saved.
