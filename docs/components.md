# Components: build your own switches, levers, gauges and panels

A component is an instrument or a control you build yourself: a fuel selector, a gear lever with its lights, an
anti-ice panel of an airliner, a round gauge that CockpitCast does not have. You build it once, in the
**Components** section of the CockpitCast window, and put it on any layout, as often as you like.

- [Make a panel](#make-a-panel)
- [Only one switch?](#only-one-switch)
- [Parts and touch areas: your own design](#parts-and-touch-areas-your-own-design)
- [Values: what a part shows or follows](#values-what-a-part-shows-or-follows)
- [Events: what a touch sends](#events-what-a-touch-sends)
- [Settings: one component for many switches](#settings-one-component-for-many-switches)
- [The look](#the-look)
- [Give it to other people](#give-it-to-other-people)
- [For developers](#for-developers)

## Make a panel

![The builder: a panel with switches on it](images/window-components.png)

1. **Components › New panel.** You get an empty plate.
2. At the right, under **Add › Ready to use**, click what you need: a switch, a selector, a gear lever, a knob, a
   light, a gauge.
3. CockpitCast asks which control it works. **Move that control in the cockpit** and click it in the list. Move a
   switch through all its positions: CockpitCast then knows their values too. (Without a flight, close the window and
   choose it later with **Find…**.)
4. Write its name, and drag it where you want it. The plate grows when it is full.
5. **Try it:** the mouse is now a finger. With **Demo** nothing goes to the sim; with **Live data** it works your
   cockpit.
6. **Put it on a layout…** saves the panel and puts it on a new layout, or on one you have. Then choose that layout
   for a screen in **Screens**.

To touch it on a screen, switch on **Settings › Cockpit controls** and allow the device: the same rules as for buttons
on layouts.

Every ready-made component can be changed: open it from the list. **Component › Put it back as it came** undoes that,
and at the end of the list you can bring back those you deleted.

## Only one switch?

Then you need no panel. In **Layouts**, choose **Insert gauge, display or component…** and take *Switch*. In its
settings, write its name and choose **Find…** beside *Control in the cockpit*. The same component can be on a layout
many times, each with its own name and control.

**Components** in a layout's settings gives all its components the same plate: graphite, black, light grey,
blue grey or brown grey.

## Parts and touch areas: your own design

What is under *Ready to use* is made with the same builder. A component has **parts** (what you see) and **touch
areas** (what a finger can do). Both have a place and a size in the component's own units; on a layout it is drawn as
large as you make it there.

- **Take it apart** turns a control on your panel into its parts and touch areas, to change them one by one.
- **Add › Parts** has the pieces of the kit: a lever, a knob, a light, a number, the marks of a gauge. Say what the part
  shows or follows ([values](#values-what-a-part-shows-or-follows)).
- **Add › Touch areas** makes something of it that can be touched. Say what it sends ([events](#events-what-a-touch-sends)).
- **Add › Shapes and pictures** is for what the kit does not have ([the look](#the-look)).

| Touch area | What a finger does |
|---|---|
| Press | A tap sends its events. With *when let go* it acts while it is held (a starter, a test button). It can repeat while held |
| Positions | A tap puts the control in a position: the nearest one, the next one, or one up or down (a tap in the upper or lower half) |
| Turn | Turned like every knob in CockpitCast: tap it, then drag. A second ring and a push are possible |
| Slide | Dragged: a throttle, a dimmer. `{}` in its event is the position |

**Find them in the cockpit** makes the positions for you: move the switch in the cockpit through all its positions,
choose it in the list, and each position has its value and its event.

A part can **follow a value** in more ways than one: turn, move sideways or up and down, fade, show only sometimes,
fill up, or change its colour. A table says what each value means. Between two rows it moves evenly; with *In steps*
it jumps. The gear light is an example: 0 is dark, from 1 it is red, from 99 it is green.

When something in a component cannot work (a wrong name, a missing bracket), the editor says so below the drawing.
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

**Find…** lists common values by name, the controls of the loaded aircraft, and whatever moves in the cockpit while the
list is open. A name that is not in it (from the guide of an add-on, for example) can be typed there.

Which names an aircraft has differs. The names that start with `B:` belong to one aircraft: the anti-ice switch
of one is not that of the other. Settings (below) make one component fit both.

## Events: what a touch sends

| Write | It does |
|---|---|
| `B:DEICE_AIRFRAME_1:1` | Puts a control of the aircraft in a position |
| `B:DEICE_AIRFRAME_1:!` | Switches it over (0 and 1) |
| `B:SOME_KNOB:+=5` `B:SOME_KNOB:-=5` | Turns it by a number |
| `L:SOME_SWITCH:2` | Sets a variable of the aircraft, in the same ways |
| `K:PARKING_BRAKE_SET:1` | A key event of the sim, with up to five whole numbers |
| `AS1000_PFD_SOFTKEYS_3` | A key of a cockpit display (an H-event) |

**▶** beside an event sends it to the sim now. For a switch of the cockpit take its `B:` name: the switch then
moves in the cockpit too, and it works in the same way in every state. Use `K:` for what every aircraft has
(gear, flaps, parking brake, autopilot), and `L:` when an add-on's own guide says so.

Nothing is sent until **Settings › Cockpit controls** is on, and until the device is allowed: the same rules as for
buttons on layouts. When a screen disappears while a finger holds a button, CockpitCast lets go of it.

A control of the cockpit that seems not to move may be held by your hardware: a switch or lever on your desk that
sends its position again and again (often flaps) puts it back at once.

## Settings: one component for many switches

*Pitot heat* and *Beacon* are the same component. What differs is a **setting**: a name and a kind (text, number,
control, value, event or colour). You add settings to a component under **Component › Settings**. Each has a short
name: in a part, `$label` stands for the setting with the short name `label`. Each copy on a layout or on a panel has
its own values for them, so one switch does for a whole overhead panel.

A setting of the kind *control* holds a name such as `B:LIGHTING_BEACON_1`: write `[$control]` for its position and
`$control:1` to set it. A setting may use the ones above it: *Lit when* can be `[$control] > 0`, so that you only have
to choose the control.

You can change a short name at any time: the component and your layouts follow.

## The look

Everything is made from one kit (`host/public/kit.js`), so that components belong together: the same plates and
screws, the same metal, one light from above, the same print and the same signal colours. When you build:

- **Take ready-made parts first.** *Add* shows them. They have few settings on purpose.
- **Choose colours by name** (the swatches): Plate, Print, Keys, Knobs, Ivory, Green, Amber, Red… A named colour
  changes with the layout's plate; a colour you type yourself stays.
- **Green** means on or safe, **amber** look here, **red** danger or moving, **blue** switched on by hand.
- Print is in capitals, on the plate, near what it names.

For a special case there are **shapes**: rectangle, circle, lines and polygons, text, arc, marks, a strip of numbers, and
**pictures** (PNG, JPEG or WebP, 4 MB at most: your own, or ones you may use). They have the same shading as the kit,
so they fit beside it. **Break it into shapes** turns a ready-made part into shapes to change as you like.

| Group | Ready-made parts |
|---|---|
| Panel | Plate, print, dark window, slot, screw |
| Controls | Switch (lever or rocker), button (square or round), knob (ridged, smooth, pointer), lever handle (bar, wheel, ball, T), cover |
| Lights and numbers | Light, lit words, number, bar, strip of numbers, pointer |
| Round gauge | Gauge body, marks and numbers, needle |

## Give it to other people

**Export** saves a component, or a layout with all its components and pictures, as one file. **Import…** takes it in.
What you have stays as it is: a component with the same name but different content gets a new one. A component is
data, not a program: it can only show values, and send the events listed in it when somebody touches it.

## For developers

- A component is `{ id, name, group, width, height, fields, parts, areas }`, checked by `host/src/components.mjs`
  (what is not known is left out). They are kept in `%LOCALAPPDATA%\CockpitCast\components.json`, pictures in
  `assets\`, named after their content.
- A part of the type `group` is a component inside this one, whole, with its own fields: that is what *Ready to use* puts
  on a panel. At most 4 deep.
- `resolve()` in `host/public/components.js` fills in the fields and turns groups, ready-made parts and named colours into
  simple parts. The host does it, so **screens only know the simple parts**: `rect`, `ellipse`, `path`, `text`,
  `image`, `arc`, `scale`, `tape`. A new ready-made part needs no change in the display app.
- The simple parts are drawn twice: `host/public/components.js` (browser, editor, local screens) and
  `client/lib/components.dart` (display app). Keep them the same. So are the touch areas and knobs: `host/public/touch.js`
  (screens in the browser, and the editor's *Try it*), and `client/lib/components.dart` with `bezel.dart`.
  `host/test/component-cases.json` holds cases that the tests of both run.
- What other people's files can hold is limited where it is saved: the size of a component with its fields filled in
  (1 MB), numbers, colours, pictures by their content.
- After a change of `kit.js` or `host/defaults/components.json`, run `node test/component-drawn.mjs` in `host/`: it writes
  what the display app's drawing tests use. A host test fails until you do.
- The host works the values out (`values.mjs`, `valueHub.mjs`), each once for all screens, and reads the sim only for
  what a screen shows (`simValues.mjs`). Messages: [protocol.md](protocol.md#components).
