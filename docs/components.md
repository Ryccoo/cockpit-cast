# Components: build your own switches, levers, gauges and panels

A component is an instrument or a control you build yourself: a fuel selector, a gear lever with its lights, an
anti-ice panel of an airliner, a round gauge that CockpitCast does not have. You build it once, in the
**Components** section of the CockpitCast window, and put it on any layout, as often as you like.

This is the full reference. New to it? Start with the
[step-by-step guide](https://cockpitcast.ludvigh.dev/components.html) on the website.

- [Make a panel](#make-a-panel)
- [Only one switch?](#only-one-switch)
- [Lights that tell you something](#lights-that-tell-you-something)
- [Pages: more than one layout on a screen](#pages-more-than-one-layout-on-a-screen)
- [Display frames](#display-frames)
- [Parts and touch areas: your own design](#parts-and-touch-areas-your-own-design)
- [Values: what a part shows or follows](#values-what-a-part-shows-or-follows)
- [Events: what a touch sends](#events-what-a-touch-sends)
- [Settings: one component for many switches](#settings-one-component-for-many-switches)
- [Other aircraft: one layout for all of them](#other-aircraft-one-layout-for-all-of-them)
- [The look](#the-look)
- [Give it to other people](#give-it-to-other-people)
- [For developers](#for-developers)

## Make a panel

![The builder: a panel with switches on it](images/window-components.png)

1. **Components › New panel.** You get an empty plate.
2. At the right, under **Add › Ready to use**, click what you need: a switch, a selector, a gear lever, a knob, a
   light, a gauge.
3. For a switch, CockpitCast asks which control of the cockpit it moves. **Move that control in the cockpit** and click
   it in the list. Move a switch through all its positions: CockpitCast then knows their values too. (Without a flight,
   close the window and choose it later with **Find…**.) A gear lever or a parking brake works at once: it is the same
   in every aircraft. So does the flap lever, for flaps with four positions (UP, 10, 20, FULL): for others, **Take it
   apart** and change them.
4. Write its name, and drag it where you want it. The panel grows when it is full, or when you put something over its
   edge. **Selector** has a list of positions: add or remove some, and write what each is called.
5. **Try it:** the mouse is now a finger. A knob is tapped first; then a drag up or to the right is more. With **Demo**
   nothing goes to the sim; with **Live data** it works your cockpit.
6. **Put on a layout…** saves the panel and puts it on a new layout, or on one you have (drag it to its place there,
   and save that layout). Then choose the layout for a screen in **Screens**. In an aircraft with glass displays (a G1000
   Cessna) screens show those first: choose your layout in the column of that aircraft.

To touch it on a screen, switch on **Settings › Cockpit controls** and allow the device: the same rules as for buttons
on layouts.

In the drawing, a click chooses what is on top; the next click at the same place chooses what is under it. With **Shift**, a
click chooses one more: move them together, or put them **In a row** or **In a column**. **Revert** goes
back to what was saved, and **Undo** takes back every step, also that one.

Every ready-made component can be changed: open it from the list. The change shows on every layout that has it; what is
on a panel is a copy and stays as it is. For one of your own, choose **Component › Duplicate** first. **Component › Put
it back as it came** undoes your changes, and at the end of the list you can bring back those that came with CockpitCast and were deleted. One
of your own is gone when you delete it: **Export** it first if you may want it again.

## Only one switch?

Then you need no panel. In **Layouts**, choose **Insert gauge, display or component…** and take *Switch*. CockpitCast asks
for its control, and writes the name of that control on it; both can be changed at the right. The same component can be on
a layout many times, each with its own name and control.

**Colour of the plates** in a layout's settings gives all its components, plates and frames the same colour: graphite,
black, light grey, blue grey or brown grey. **Plate colour**, below the drawing in the builder, gives one component its own.

## Lights that tell you something

*Indicator light* and *Lit words* (group **Lights**) only show: a touch on them does nothing. CockpitCast asks what the light
shows. Move the switch in the cockpit and click it in the list, or choose a value such as *Beacon light*. The light takes
that name; write another one at **Name**. **Lit when** can also compare: *is below* 10 for low fuel. A light needs no
permission in *Cockpit controls*.

## Pages: more than one layout on a screen

A **Page button** (group **Pages**) shows another layout on the screen it is on: lights on one page, fuel and gear on the next.

![Three pages on one screen: the button of the page you see is lit](images/pages.gif)

1. Make a layout for each page.
2. On each, insert *Page button* and choose the layout at **Goes to**. The button takes the name of that layout. *Back* goes to
   what the screen shows normally.
3. In **Screens**, choose the first page for the screen. The others need no screen.

The button of the page you see is lit, so you can put the same row of buttons on all pages. **Copy** and **Paste** do that.

- A page button turns its own screen, on every device that shows that screen. Other screens stay as they are.
- It changes nothing in the sim. It works with *Cockpit controls* off, and on devices that may not press.
- The screen goes back to its normal content with another aircraft, when the sim closes, and when you choose something
  else for it in **Screens**.
- A button that goes to a page cannot also have something under **When let go**.
- It needs a screen. A device that shows a layout of its own choice (not *Screen 1*, *Screen 2*…) has no pages.
- A screen that shows only a glass display has no place for a button. Put the display and the button on a layout, and choose
  that layout for the screen.
- **Export** of a layout has the pages its buttons go to in the same file.

## Display frames

A frame is a glass display with the keys and knobs of its unit around it, as one component. In **Layouts**, choose **Insert
gauge, display or component…**, then **Display frames**. On an empty layout it becomes as large as fits. At the right,
choose which **Display** is in it. A cockpit can have some units twice (GNS, GTN,
radios, touch controllers, CDUs). When you take the display of the second one (its name ends in 2), the keys go to it too;
the 787 has a **Keypad** setting for that instead.

| Frame | For |
|---|---|
| G1000 PFD and MFD, each also with autopilot keys | Aircraft with the G1000 NXi, like the Cessna 172 |
| GNS 530, GNS 430 | The older GPS units |
| GTN 750, GTN 650 | The touchscreen GPS add-ons |
| G3X Touch | Light aircraft with that display |
| G3000 PFD and MFD, touch controller wide and tall | G3000 and G5000, like the TBM 930 and the Vision Jet |
| KX 155A, KR 87, KT 76C, KAP 140 | Radio, ADF, transponder and autopilot of older panels |
| Airbus MCDU, and the one of the A320neo of MSFS 2020 | Airbus |
| Boeing CDU 737 and 747, 787 lower display and keypad | Boeing |
| Pro Line 21 CDU | Citation CJ4 |
| Airbus display, Boeing display, plain frames | Displays without keys: PFD, ND, ECAM, EICAS, or anything else |

Names of keys belong to an aircraft or a unit. An add-on aircraft with names of its own needs other events: open the
frame in **Components**, make a copy with **Component › Duplicate**, and change them ([events](#events-what-a-touch-sends)).
**Take it apart** gives a group of keys as single ones.

Good to know:

- Not tested in a cockpit yet: the GTN 750 and 650 (add-ons; the names of their keys come from what others wrote about
  them), the KAP 140, the tall touch controller, the 787, and the MCDU of MSFS 2020 (names from the sim's own files).
  Please tell us when a key does nothing.
- When a frame stays black, choose its **Display** again: the same unit can have another name in another aircraft (with
  a number or without one).
- With a GNS 530 and a GNS 430 in one panel, the GNS 430 is often the second radio. Set its **Unit in the cockpit** to 2,
  and its volume knobs turn COM 2 and NAV 2.
- Of two GNS units of the same type, the second one may also take the keys of the first one's frame: that is how the
  sim's units listen.
- The small COM knob of the KX 155A goes up in both directions: a fault of the sim's radio (seen in MSFS 2024). Push the
  knob once (hold it for a moment), and it goes up and down in small steps.
- The right knob of the G3X Touch did not change the altimeter setting ("Baro") in the VL-3: the sim does not do it for
  its own knob event either (seen in MSFS 2024). On other pages the knob works.

To build a frame of your own, put **Add › Shapes, pictures, displays › Display** on a component, with the kit's *Screen
opening* under it. A display lies over everything else of its component, and cannot turn or fade. For a display that
can be chosen on each layout, add a setting of the kind *Glass display* under **Component › Settings**, and
choose that setting as the display.

## Parts and touch areas: your own design

What is under *Ready to use* is made with the same builder. A component has **parts** (what you see) and **touch
areas** (what a finger can do). Both have a place and a size in the component's own units; on a layout it is drawn as
large as you make it there.

- **Take it apart** turns a control on your panel into its parts and touch areas, to change them one by one.
- **Add › Parts** has the pieces of the kit: a lever, a knob, a light, a number, the marks of a gauge. Say what the part
  shows or follows ([values](#values-what-a-part-shows-or-follows)).
- **Add › Touch areas** makes something of it that can be touched. Say what it sends ([events](#events-what-a-touch-sends)).
- **Add › Shapes, pictures, displays** is for what the kit does not have ([the look](#the-look)), and for
  [glass displays](#display-frames).

| Touch area | What a finger does |
|---|---|
| Press | A tap sends its events. With *when let go* it acts while it is held (a starter, a test button). It can repeat while held |
| Positions | A tap puts the control in a position: the nearest one, the next one, or one up or down (a tap in the upper or lower half). With the nearest one, a finger can also pull the control from position to position, like a lever. *Under a cover*: while it is in its first position, the first tap only opens the cover (it turns green), and a second one within 5 seconds switches |
| Turn | Turned like every knob in CockpitCast: tap it, then drag. A second ring and a push are possible |
| Slide | Dragged: a throttle, a dimmer. `{}` in its event is the position |

**Find them in the cockpit** makes the positions for you: move the switch in the cockpit through all its positions,
choose it in the list, and each position has its value and its event. What is written at the positions, and how far a knob
turns, are parts of your own design. (The *Selector* does all of it by itself.)

A part can **follow a value** in more ways than one: turn, move sideways or up and down, fade, show only sometimes,
fill up, or change its colour. A table says what each value means. Between two rows it moves evenly; with *In steps*
it jumps. The gear light is an example: 0 is dark, from 1 it is red, from 99 it is green.

When something in a component cannot work (a wrong name, a missing bracket), the editor says so above the drawing.
When the host gives no data any more, a component says **NO DATA**, as the gauges do.

## Values: what a part shows or follows

| Write | It is |
|---|---|
| `[GEAR HANDLE POSITION, bool]` | A sim variable and its unit. An index belongs to the name: `[GENERAL ENG RPM:2, rpm]` |
| `[B:DEICE_AIRFRAME_1]` | The position of a control of the loaded aircraft (an *input event* of the sim) |
| `[L:SOME_SWITCH]` | A variable of the aircraft itself. Many add-on airliners use these |
| `{ias}` | A value of the ready-made gauges |

They can be put together: `+ - * / %`, `== != < <= > >=`, `&&` `||` `!`, `a ? b : c`, and `abs` `round` `floor`
`ceil` `min(a, b)` `max(a, b)` `clamp(x, low, high)` `mod(x, y)`. True is 1 and false is 0.

```
[GEAR LEFT POSITION, percent] > 0 && [GEAR LEFT POSITION, percent] < 100       the wheel moves
[FUEL TOTAL QUANTITY, gallons] < 10 ? 1 : 0                                    low fuel
```

A setting such as *Lit when* often compares one value with a number. Choose the value with **Find…**, then *is below*,
*is above* or another one, and the number. **Find…** later changes only the value; the rest of what you wrote stays.

**Find…** lists common values by name, the controls of the loaded aircraft, and which of those move in the cockpit while
the list is open. An aircraft's own variables (`L:`) are not in it, also not when they move: type the name there (the guide
of an add-on often has a list).

Which names an aircraft has differs. The names that start with `B:` belong to one aircraft: the anti-ice switch
of one is not that of the other. [Other aircraft](#other-aircraft-one-layout-for-all-of-them) makes one switch fit both.

## Events: what a touch sends

| Write | It does |
|---|---|
| `B:DEICE_AIRFRAME_1:1` | Puts a control of the aircraft in a position |
| `B:DEICE_AIRFRAME_1:!` | Switches it over (0 and 1) |
| `B:SOME_KNOB:+=5` `B:SOME_KNOB:-=5` | Turns it by a number |
| `L:SOME_SWITCH:2` | Sets a variable of the aircraft, in the same ways |
| `K:PARKING_BRAKE_SET:1` | A key event of the sim, with up to five whole numbers |
| `AS1000_PFD_SOFTKEYS_3` | A key of a cockpit display (an H-event) |

**Press** sends up to eight events with one tap, in their order. *Push button* has one: **Take it apart** to give it more.
An event cannot have a condition or a delay.

**▶** beside an event sends it to the sim now. For a switch of the cockpit take its `B:` name: the switch then
moves in the cockpit too, and it works in the same way in every state. Use `K:` for what every aircraft has
(gear, flaps, parking brake, autopilot), and `L:` when an add-on's own guide says so.

Nothing is sent until **Settings › Cockpit controls** is on, and until the device is allowed: the same rules as for
buttons on layouts. When a screen disappears while a finger holds a button, CockpitCast lets go of it.

A control of the cockpit that seems not to move may be held by your hardware: a switch or lever on your desk that
sends its position again and again (often flaps) puts it back at once.

## Settings: one component for many switches

*Pitot heat* and *Beacon* are the same component. What differs is a **setting**: a name and a kind (text, number,
control, value, event, colour, glass display or page). They stand at the top under **Component**, each with what it starts
with. **+ Add a setting** makes one, and **⋯** beside it shows its name, its kind and its short name. In a part,
`$label` stands for the setting with the short name `label`. Each copy on a layout or on a panel has
its own values for them, so one switch does for a whole overhead panel.

A setting of the kind *control* holds a name such as `B:LIGHTING_BEACON_1`: write `[$control]` for its position and
`$control:1` to set it. A setting may use the ones above it: *Lit when* can be `[$control] > 0`, so that you only have
to choose the control.

A setting of the kind *page* holds a layout: an event `CC:PAGE:$page` shows it, and `$page_here` is 1 on that layout and
0 on others.

You can change a short name at any time: the component and your layouts follow.

## Other aircraft: one layout for all of them

The same light switch can be `B:LIGHTING_BEACON_1` in one aircraft and `L:BEACON_SW` in the next one. One switch on your layout
can have a name for each:

![A beacon switch with a second control, for another aircraft](images/components-aircraft.png)

1. Load the other aircraft and open your layout. When the switch does not work there, click it.
2. At the right, under **Other aircraft**, press **+ Add one for the …** and choose the control, as for the first one. (Where
   the switch already works, the button says **+ Add one for another aircraft…**.)
3. **Save.** From now on each aircraft uses its own. The one marked *used now* is for the loaded aircraft.

The values of the positions can differ too: they stand below the control. Everything else (name, colour, place) is the same in
all aircraft. A light, a gauge and a button have the same section, and so has each control on a panel in **Components**.

Which one is used, in this order:

1. The one that is **For** the loaded aircraft. What you add in an aircraft where the switch does not work
   is for that one; × at its name takes it off.
2. In an aircraft that no one is for: the first whose controls (`B:`) that aircraft has.
3. Else the first that is for no aircraft in particular, else the first one you made.

So two aircraft that both have `B:` names need no choice. Whether an aircraft has an `L:` variable, the sim does not tell:
load that aircraft and press **Use it in the …** on the one that works there.

The gauges of CockpitCast itself (a dial, the airspeed, the altimeter, the vertical speed) can have other settings in each aircraft
too, for example the range and the colour arcs: click the gauge and press **+ Add settings for the …**.

One control can have 16 of these. A panel or switch that is completely different in an aircraft is better on a layout of its own:
**Screens** has a column for each aircraft.

## The look

Everything is made from one kit (`host/public/kit.js`), so that components belong together: the same plates and
screws, the same metal, one light from above, the same letters and the same signal colours. When you build:

- **Take ready-made parts first.** *Add* shows them. They have few settings on purpose.
- **Choose colours by name** (the swatches): Plate, Label, Keys, Knobs, Ivory, Green, Amber, Red… A named colour
  changes with the layout's plate; a colour you type yourself stays.
- **Green** means on or safe, **amber** look here, **red** danger or moving, **blue** switched on by hand.
- Labels are in capitals, on the plate, near what they name.

For a special case there are **shapes**: rectangle, circle, lines and polygons, text, arc, marks, a strip of numbers, and
**pictures** (PNG, JPEG or WebP, 4 MB at most: your own, or ones you may use). They have the same shading as the kit,
so they fit beside it. **Take it apart** turns a ready-made part into shapes to change as you like.

| Group | Ready-made parts |
|---|---|
| Panel | Plate, label, dark window, screen opening, slot, screw |
| Controls | Switch (lever or rocker), button (square or round), knob (ridged, smooth, pointer, two rings), lever handle (bar, wheel, ball, T), cover |
| Lights and numbers | Light, lit words, number, bar, strip of numbers, pointer |
| Round gauge | Gauge body, marks and numbers, needle |

## Give it to other people

**Export** saves a component, or a layout with all its components and pictures, as one file. **Import…** takes it in.
What you have stays as it is: something with the same name but different content gets a number after its name. A component is
data, not a program: it can only show values, and send the events listed in it when somebody touches it.

## For developers

- A component is `{ id, name, group, theme, width, height, fields, parts, areas }` (`theme` only when it has a plate of its
  own), checked by `host/src/components.mjs`
  (what is not known is left out). They are kept in `%LOCALAPPDATA%\CockpitCast\components.json`, pictures in
  `assets\`, named after their content.
- A part of the type `group` is a component inside this one, whole, with its own fields: that is what *Ready to use* puts
  on a panel. At most 4 deep.
- `CockpitKit.selector()` in `kit.js` makes a selector from a list of positions. The builder shows that list as long as the
  component is exactly what `selector()` makes; after *Take it apart* and a change it is parts like any other.
- `resolve()` in `host/public/components.js` fills in the fields and turns groups, ready-made parts and named colours into
  simple parts. The host does it, so **screens only know the simple parts**: `rect`, `ellipse`, `path`, `text`,
  `image`, `arc`, `scale`, `tape`. A new ready-made part needs no change in the display app.
- The simple parts are drawn twice: `host/public/components.js` (browser, editor, local screens) and
  `client/lib/components.dart` (display app). Keep them the same. So are the touch areas and knobs: `host/public/touch.js`
  (screens in the browser, and the editor's *Try it*), and `client/lib/components.dart` with `bezel.dart`.
  `host/test/component-cases.json` holds cases that the tests of both run.
- What other people's files can hold is limited where it is saved: the size of a component with its fields filled in
  (1 MB), numbers, colours, pictures by their content.
- A part of the type `display` (`display`: its id, `fit`) is not drawn with the others: `resolve()` gives those apart, as
  `displays`, and the host sends each as a `glass` item of the layout, with `of`: the item it belongs to. So screens need
  to know nothing new. A layout is never saved with such items.
- `node host/tools/make-frames.mjs` writes the display frames into `host/defaults/components.json`. Change them there, not
  in the file. It also says where the names of the keys come from. The editor sets the fields `unit` (a number) and `keys` (a text)
  of a component when its display is chosen (`unitOf()` in `components.js`).
- After a change of `kit.js` or `host/defaults/components.json`, run `node test/component-drawn.mjs` in `host/`: it writes
  what the display app's drawing tests use. A host test fails until you do.
- The host works the values out (`values.mjs`, `valueHub.mjs`), each once for all screens, and reads the sim only for
  what a screen shows (`simValues.mjs`). Messages: [protocol.md](protocol.md#components).
