# ADR 0031: Draw every board view with one three.js renderer service

**Date**: 2026-12-06\
**Status**: Accepted

## Context

The bench needs a 2D boardview, a 3D board and a schematic, linked by reference designator and net.
Boards have thousands of parts, pads and copper segments, so the views must draw on the GPU with
instancing. An Effect UI mount stops when its element leaves the page, such as when a panel docks or
a tab hides.

## Decision

A scoped renderer service in `src/ui/render` draws every board view with three.js. It owns the WebGL
context and the GPU buffers, does not import `effect/ui`, and lives as long as the bench page, so
docking a panel does not rebuild buffers. Each view attaches through one mount, and a pick names a
stable pad ID from the board pack. A pure function turns the board, projection and selection into
instance buffers, so it can be tested without WebGL.

Microscope and 3D share one board assembly and lighting. Microscope locks an orthographic camera for
precise probing, and the perspective camera orbits only the selected face. Both pick the nearest
visible surface. Boardview hides the assembly to expose the imported lands for inspection and cannot
place a probe. Linked views share side, center and magnification. An independent drawing may show
the opposite side, and relinking follows the physical board. Only a physical flip lifts handheld
probes.

The offline importer uses KiCad to tessellate reviewed STEP models inside the board sandbox. The
renderer reuses geometry across placements and falls back to estimated packages or bare pads for
missing references. Model surfaces can occlude a pad. A probe can select an imported pad through a
reviewed terminal or a uniquely matched foot on that pad. Solder and material response remain visual
estimates.

A part gets no body when KiCad flags it as not populated. An explicit marker in its value or fields
also removes the body, but only as an estimate that names its source. Never record it as KiCad's own
flag. If markers disagree, or only hint at it, keep the body. Pads, nets and holes never change.

Without a model, a drilled part keeps the closed outline in its own footprint as its case. Leave the
pads bare only if the footprint's own name says the part is open, a separate board that gets no
raised board below, or upright and of no family below. An upright diode, resistor or coil gets a
cylinder if the fabrication layer draws its circle around one hole and its lead from there to the
other. From above it hides only the contact that it stands on. Its underside stands clear of the
board, as in KiCad's models: 0.5 mm for a diode, 1.3 mm for a resistor and 0.3 mm for a coil. The
name must say that the part is axial, or a diode, resistor or coil of KiCad's form, and not a clip,
a spring, a connector, a potentiometer or a photodiode. Its length comes from its name, and a length
that no axial part of that thickness has gives no body. Without a stated length it is twice the
diameter and at most 9.5 mm, as in most of KiCad's models of upright diodes. An upright LED whose
circle is drawn open on the silkscreen takes the diameter in its name. Arcs around the middle of its
two leads must show at least half of the rim. A name with a right angle, a side view, a spacer, an
adapter or a light pipe gives no case there, because the lens is then somewhere else.

A name in KiCad's form can state the family of a drilled part, such as a ceramic disc, a film
capacitor, a round LED, an HC-49 crystal or a TO-92. Then its height is that of KiCad's 3D models of
the family. A lying axial part is as high as it is thick. A disc is drawn as a box, so it gets 0.7
times its diameter. That is a compromise: a box of the full height hides contacts that can be seen
past the round edge, and a lower one shows contacts that the disc hides. A height in the name or the
description goes first. Such a height is an estimate: a film capacitor gets the usual height for its
length, and an upright TO-220 only that of its plastic, because its tab is much thinner. Any other
drilled part without a known height is drawn 2 mm high. A lying part ends at its drawn case, because
its leads run beside it. A neighbour never removes such a body, because parts do sit over headers,
vias and small chips. A library nickname describes a collection, so it never decides. A courtyard
only limits a size, except for the named parts below.

If a fabrication drawing only marks single leads, the silkscreen stands in for it. The lands decide
what counts as a lead: each stroke lies on one land and is no longer than a common land. The same
goes for a drawing of round marks no larger than a land and beside the middle of the part, because
they show pin one. No body is narrower than 0.2 mm, the width of the smallest stock chip, 01005. An
open side is no objection when a header name states a grid that the pins confirm, because the
housing is then as wide as its rows of pins. Without any drawing, such a header gets its case only
if its courtyard has room for the housing. Bare pins without a courtyard can be meant to stay open.
A header name that ends in bare holes or pads gets no body, even with a drawing. Neither does the
name of a leaded chip package that also says adapter, clip or socket.

Other libraries call a plain header `pin_strip_4` or `Header-1x30`. Such a name counts only as a
whole, because one more word can state bare holes, a socket or another direction. The drilled pins
must form the grid of that name at a pitch of 2.54 mm. All four sides of the housing must be drawn
around that grid, and nothing beyond them. The holes must suit a post of 0.64 mm. A shown 3D model
must be named after a header or a pin strip. If the designer hid the only 3D model, the holes may be
left bare for wires, so the part gets no body. The same goes for a value, a description, a tag or a
model that speaks of a socket, bare holes, pogo pins, test points or a castellated edge.

The file name of a footprint's only visible 3D model can say that a drilled, upright pin header is a
socket, or the reverse. It counts only if it is a plain header or socket name with the same rows,
pins, pitch and direction as the footprint name, and if the pins confirm that grid. Otherwise the
footprint name wins. The model name changes only the type and height of a case that is already
there. It never adds, moves or resizes one. A surface header keeps its type, because its outline
differs from that of a socket. The name is only a hint, so the case stays an estimate. If the author
of a layout left the wrong model in place, the type is wrong too.

A part whose words name no known family can still have a clear outline. After all other rules, it
gets that outline as its case, with an opening over every contact, because nothing proves which ones
the part covers. So such a case never hides a contact that showed before. Only the lands of a grid
at least four rows deep both ways stay covered, because no probe gets between the balls of a part.
The same limits apply as for the named parts below, and there are six more:

- Two rows of pins with words for sockets or headers wait for a board, so their outline can show the
  absent board. They get no case.
- Names of bare contacts and marks give no case, such as headers, jumpers, test points and logos.
  Neither does a footprint that takes the part on either face.
- A line close around a row or field of pins shows a pin header, which can be open or carry a board.
  The case must reach at least 1.5 mm past the pins. This distance is chosen, not measured.
- Silkscreen gives none if it goes around all of the few lands of a small part or runs between them.
  Nor does it if it lies off the middle of two lands, as the bar of a diode does.
- A contact of another part under the case gets an opening too, because a display or a plug-in board
  stands over smaller parts. The outline may then reach at most 4 mm past the part's own contacts,
  unless the part is a battery holder. Otherwise it can show a cartridge that lies beside the part.
- A case that runs into a board plugged in above gives none, because one of the two must be wrong.

The outline can include the leads or the room for a plug, so the case can be too large. Its type can
rest on weaker signs than for other parts: a word in the name that does not fit the designator, a
row of pins under a board, or the usual meaning of designators such as J, L and Y. A wrong type only
changes the look of the case, because it covers no contact.

A drilled socket for a chip in a PLCC gets its drawn case, if its name says so and its pins are
those of such a socket. Its two rings of pins must have the size that the maker states for that
count, and the case must reach as far past them as the makers' cases do. The height comes from the
drawing of one maker. A surface socket has other lands, so this rule does not cover it.

An outline can also frame a part together with its lands. It is no case if the lands lie beside
another outline inside it, as bent leads do. A name alone never proves such a frame, because flat TO
packages and many with SOT or SO names cover their lands.

A case may newly cover the part's own contacts only if its reference and a whole word of its
footprint name both state a family that KiCad's 3D models show resting on the board. Here an upright
LED, transistor or header stands over its holes. A transistor whose case is deeper across its row of
leads than along it lies down, so it gets no case. The drawn case must hold every hole, or stand on
its mounting tabs with every contact in front of one wall. A surface switch must show a toe of each
contact. A closed outline goes before a frame of broken lines, because two drawings can share such a
frame. If outlines disagree about the metal they hide, draw no case. For members of a family without
a model of their own this is an inference, so the case stays labelled as estimated and can be wrong.
A broad family name can also mislead, as for a relay shield or a transformer for a chassis.

Drop such a case if it passes the courtyard or would hide a contact of another fitted part on the
same face. A via that shares its number with a surface pad of that part is no such contact, inside
the pad or beside it. A leg beside the pad is one, as of a USB shell. Its hole is larger than that
of a via. The same goes for a drawn circle around the middle of both leads of a capacitor, which is
its can. A circle much wider than any stock can for that lead spacing is not one. A full row of pins
at header pitch can carry another board, so it gets no such case unless the name says that it holds
wires or names a part that has its own pins in a row.

A wire housing comes last: the other rules go first, and only a part they leave without a body can
get one. The whole words of its own footprint name, its pads and its drawing must agree. If two
outlines disagree about which metal they hide, draw no case. For a wire housing a vertical name
means that it stands on the board, so its pins are covered. A side-entry housing stops at the notch
behind it, because its pins stay open there. The same limits apply as for the families above: the
case is an inference for members without a model, and a contact of another fitted part prevents it.

KiCad has no 3D model of the Mini-Fit Jr headers from Molex, so the maker's drawings give the size
of two types: the upright 5566 without pegs and the angled 5569 with one row of pegs. The name must
state the type and the number of circuits. The numbered pins must lie as on the drawing, and an
outline of that size must be drawn on that side of them. The angled one leaves its pins open behind
it. The other types get no size here, because no drawing of them was read.

A part that no other rule fits can still get a case if its words name a family that rests on the
board and a drawn outline explains its contacts. The outline goes around the part, and every contact
lies on it or right beside it. The fabrication layer goes before the silkscreen. A generic pin
header or pin socket is no such family. Neither is a lying switch or crystal, a full row of pins
under a module, or a footprint that takes the part on either face. The case may hide a contact only
if KiCad's 3D models of that family hide it in the same place. Every other contact, such as one in a
card holder or at the wall of a jack, stays free through an opening in the case. A name does not
always say that a part lies down. So a D-sub hides its pins only if its name says that it stands
upright, and a box header or an LED also if its case stands over the middle of them. An empty
battery holder shows its middle contact. If the openings would take most of the case, draw none.
KiCad has no model of a round DIN socket or an encoder, so their hidden pins are a guess from other
jacks and switches. The case is an estimate, and so are its openings.

A tactile switch at a right angle covers its two contacts and stands on two metal tabs behind them.
KiCad's 3D models of the C&K PTS645V show this. The importer follows the drawn case, which must show
the button in front, both legs and the free area between them. Each tab must lie at its own leg. The
height of 7.0 mm is that of these models, so the case must have about their width. It is an estimate
for other makes: the drawings give 7.1 mm for the Alps SKHH and 7.4 mm for the Omron B3F-315x. The
button itself is not drawn. A lying slide switch stands on more contacts, so it still gets no case.

Some footprints draw such a part only on a user layer. That layer also holds keep-outs, mating
plugs, cable room, key spacing, screw heads and dimensions. Most of those hold all lands of a part
or none, but leads leave a part through its walls. So a user layer gives a case only from a closed
outline that more than half of the lands run out past. If another closed outline there touches more
lands, the first is only a detail such as a shaft, and it gives none. If the larger outline is not
closed, the detail is still taken for the part, as for some lying potentiometers whose silkscreen
lies on a user layer. A circle gives none, because the coin in a holder and the mark of a hole cross
lands as well. Outlines that disagree about hidden metal give no case. The outline can go around the
tips of the leads, so every contact stays open. The fabrication layer and the silkscreen go first,
and a user layer never settles a doubt in them. A knob drawn beside loose lines gives none.

A courtyard comes last, because most only show the room around the lands. It shows the part in two
cases. The first is a line that more than half of the lands cross. The second is a line with steps
that passes every land by at least 1 mm on three sides. In KiCad's own library such a line follows
the drawn part, 0.5 mm outside a connector or crystal and 0.25 mm outside other parts, so the case
ends that far inside the line. A plain rectangle, a second line or a drawing past the line gives no
case. Neither does a line that reaches more than twice the span of the lands past them, because it
can hold the room for a cable. Shorter cable room would still be taken for the part. Every contact
stays open under a courtyard case, and so does each free corner beside the steps.

Silkscreen stops where a land crosses it. If only such gaps break an outline, it still goes around
the part, but then every contact stays open. For a switch or an encoder, a closed outline that is
much smaller than the whole drawing and touches no contact is only the knob. The case is then the
whole drawing, which can include the leads, so every contact stays open.

The front of a port may pass its courtyard by up to 1 mm on one side, where it hangs over the edge
of the board, unless only the silkscreen shows it. The case ends at the courtyard. A round case
shrinks on its center instead, because it is drawn whole.

The copper of a contact can lie beside the position of its pad. Where every contact stays open, an
opening goes around the copper, so seen from above all of it is free. Any other opening goes around
the position, and the case can hide a strip of such copper. KiCad's models of coaxial connectors
cover that strip. Other parts have no such proof, so in three situations an opening goes around
both: if the front of a port hangs over its courtyard by more than 0.3 mm, if the part covers a
target, or if the footprint draws the mask opening of a land. Coaxial connectors keep the strip
hidden there too. From a slant a case can hide more, as the real part does.

A numbered land is a contact of its part if the mask opens over it. The footprint can say so by a
setting of the pad or by a drawing on the mask layer. A drawing outside the footprint says nothing
about its contacts, so such copper is only bare.

A lone bare land without a number or a net is a target for a camera and belongs to no part. A large
part can stand over it, but only the fabrication layer shows that. Such a case leaves the target
free through an opening. A small chip or crystal over a target gets no case, and neither does a part
that any other layer outlines there.

If the case of a drilled part comes from its fabrication layer or its silkscreen, a hole beside it
can only be reached by a lead. So an estimated wire runs from the wall in front of the hole down
into it. A case from a user layer or a courtyard is too rough for that. A probe on a wire reaches
the contact in its hole, because the lead is soldered there wherever it bends. The wire hides all
other metal under it, as a real lead does.

Draw none if the hole is smaller than 0.35 mm, as a via is, if it lies off a corner, if no case
stands at that wall, or if the pad has no number or names a shield or a tab. S1 names a shield, but
on a switch it is a contact. A contact with a second hole that the part may use instead gets none,
nor does a surface package on lands with holes. A part that stands on one of its contacts gets none
either, because the lead to another can come from its top. The exception is a part with two contacts
and the middle of its case over one of them. It stands on end, so its other lead bends down into the
other hole. A real lead can pass over other metal, but an estimate must not hide it. So a wire that
would cross another pad, its hole or the body of another part is left out. A via is no contact that
a probe can name, so a wire may cover one. The path of a wire is a guess, because real leads are
bent by hand.

A drilled part is soldered on the face away from it. So each numbered, plated hole of a part with a
body gets the end of a lead and solder there. A probe on that lead reaches the contact of its hole.
The end stands 1 mm out of the board and fills most of its hole or slot. Both are estimates, because
the file does not describe the lead.

Leave a hole open if it shares its number with a land, because it can be a via or a second way to
fit the part. The holes of a metal shell are the exception, but not if the land is on the far face.
Leave a hole open too if it only holds the part and is round and wider than 2 mm, because it can
take a screw, or if the lead would meet another contact or the body of another part.

A land that runs out at least 0.2 mm past the case of a surface part gets an estimated foot from the
wall to the end of the land. A probe on it reaches that land and no other pad. This holds for
switches, connectors, capacitors and LEDs, where the 3D models that KiCad has show metal in that
place. KiCad has no such models for many flat cable sockets, upright wire housings, D-subs at the
board edge and some LEDs, so their feet are a guess from similar parts. A real lead often ends well
before the end of its land and can be lower or higher than drawn. The models agree on neither, so
the foot only shows that a lead is there.

A notch around a contact does not take the wall away, so the foot still starts there. A land that
ends beneath a chip only cools it, so it gets no lead.

The case of a chip can come from a plain drawing that does not show its leads. Such a chip gets feet
if every land that runs out past the case does so by at least 0.6 mm. The lands of a leadless chip
run out less. On 40 real boards, those of chips with legs and the right case ran out at least 0.75
mm. The limit is a choice below that.

Coils get no feet, because the small ones are bare blocks whose lands run out just as far. For the
same reason nothing of 2 mm or less gets feet, and an LED needs four alike lands. The name or value
of a capacitor must state a type that has leads, and no word there may speak against it. A mounting
tab has a land of its own size, so a land that no other contact shares gets no foot. Neither does a
land at an opening in the case, because the models disagree there. The limits are guesses that fit
those models. A key switch socket stands on pegs in the board, so its two lands are contacts at any
size.

Leadless chips, crystals, LEDs, sensors, modules, and coils and capacitors on bottom lands, have no
leads, but most of them show metal in their walls. So each land that meets a wall gets a flat
contact in that wall. A probe on it reaches that land. A land that ends or starts more than 0.05 mm
from the wall, half the width of a drawn line, gets none. The same layout can hold a part that shows
no metal at its sides, and nothing in the file tells them apart. A module whose solder lands are
known gets none, because it is drawn with an edge of its own. The width and height of the contact
are guesses.

The metal ends of a resistor array carry the contacts of their lands, as the end caps of a single
chip do. A part with holes that the user calls a module shows metal on top of its rim over each
numbered surface land that runs out at least 0.2 mm past its wall and covers at least 0.2 mm of the
module. The metal ends before a hole that crosses its border. A probe on that metal reaches the
land, because such a module has the contact in its own edge. The shape of the metal is a guess.

A name such as DIP254P762X508-20 states a chip in a standard DIP. If the pins agree with the pitch,
the span and the count in it, the chip gets the body of a common maker's DIP, close to JEDEC MS-001,
for 14 to 20 pins in rows 7.62 to 8.26 mm apart. A name of that form with any other word gives none,
and neither does another designator than U or IC. A fabrication drawing goes first. Without one, a
socket under such a name is drawn as a chip.

Some libraries build the heat land of a leadless chip from touching rectangles with a via each. The
importer reads these as one land if other lands lie on opposite sides of them.

The size code of a two-terminal chip goes before a drawing that has the length of the code but is
narrower, because old libraries draw some coils too narrow. Small letters in a name such as r_0603
mean the same as capitals. The case letters A to D of a tantalum capacitor stand for the sizes 3216,
3528, 6032 and 7343. Without a height in the name it gets the usual one of its case, 1.8 to 3.1 mm,
as an estimate. Its two lands may differ in width.

A layout from another program can have footprints without any name. Then lands alone may give a
resistor, a capacitor or a ferrite bead one of the sizes 1005, 1608, 2012 and 3216. The two lands
must be alike and must suit that size as those of KiCad's footprints do. Lands that lie near a
second size give none. Neither do lands for a 3225 chip, because a tantalum capacitor of size 3528
has similar ones. A fabrication drawing goes first, and a silkscreen outline of another size
prevents the body. With the names hidden on 71 boards, 5 of 3033 sizes were wrong, and 358 parts got
none. A MELF resistor on lands like those of a chip, such as MMU-0102 or MMA-0204, gets the body of
a chip. Coils and fuses get no size this way. Coils have too many sizes for their lands to tell.

A person can put a name after the letters of a designator, as in R_GATE_1. All rules go by the
written designator first. Only a part that still has no body at the end is read once more, as R1. So
a label can add a body, but it never changes or removes one. It counts if the letters name one kind
of part and an underscore follows, or if the designator has no number, such as R?. If the names of
the footprint and its only model state only types that the letters do not allow, as for C_BAT on a
battery clip, the label gives nothing. A description does not count here, because it often mentions
what a part works with. Letters such as J, S, H, MH and TP never count this way, because they can
also start the name of a signal, a hole or a test point. A hyphen does not either, because it joins
any two words, as in D-SUB. Two holes without a drawing, or two lands without a name, get no body
from a label, because they can be for wires. The letters can still mislead. A crystal with four pins
and no fabrication drawing gets the case of a transistor if its label is Q_XTAL, as it does if its
designator is Q1. The user always sees the written designator.

A small chip or crystal ends where its leads come out. A body size in its name goes before a
drawing. If the name cites one standard package, such as SMB, SOD-523, SOT-23 or SOT-89, or is an
IPC-7351 name of a QFP, the size is that of the public standard. The height comes from the same
drawing, except for a QFP, and is labelled as an estimate like the rest of the body. SOT-23 alone
means the case with three contacts, because the ones with five or six are wider. A fabrication
drawing goes before a standard size, and silkscreen goes after it, because it runs around the body.
The contacts must agree with that size. For a flat cable connector whose size is only a guess from
its row of contacts, a drawn outline replaces the guess.

A card holder ends at its own square corners if its drawing shows at least three of them and passes
that frame on one side only. What lies past it there is the card in its slot, not the holder. The
drilled contacts under the holder stay covered.

The shell of a port needs a drawing. Its mounting tabs show where it is fixed and not where it ends.
Leads drawn in front of a shell are not part of it.

A type says what an outlined case is. It comes from whole words in the part's own name, value,
description, tags and stated fields, and from the name of its only model. The designator must allow
that type. A designator that is no usual letter for a kind of part, such as RESET, allows every
type. Then a name of the footprint or model must state it, because a description alone is too
little. If a name there also speaks of a header other than a box header, a wire, a cable, a strip or
a breakout, the part itself is somewhere else and gets no type. A card socket may be numbered as a
chip if its footprint name says that it is one. Words that name two types give none. One case is no
such conflict: a footprint whose own name says that it is a terminal block, on a symbol that calls
it a pin header. A maker's part number is such a word only as described below. The words never
change the size or the outline of a case. The import does not keep the description, tags or fields
that it reads for this. The type is an estimate.

A chip whose words name no type is still leadless if its lands say so. All of its lands are on the
surface. Those at the walls start under the case, with at least half of their length inside, and
stand closer together than 0.75 mm. A broad land for heat lies wholly inside. A bent lead stands
mostly outside its case, and boards and other leaded cases use a wider pitch. A part that is called
a module or a radio gets no such type, and neither does one whose drawing shows the leads beside the
case. A single frame drawn around the tips of the leads looks like a leadless case, and the import
cannot tell the two apart.

A maker's part number names a type only if all of this holds. It stands in the value or in the name
of the footprint or model, because other texts can mention a part that goes with this one. It is one
whole number from a list of series in the importer, each of which the maker documents as one kind of
part. The number itself states the pins and the pitch, and every contact of the part must agree with
both. The part must fit the same rules as one that words name, so its case comes from its own
drawing and never from the number. A series is listed only if the maker's own 3D models stand in the
holes of the maker's own footprints and, seen from above, cover the contacts that the drawn case
hides, with at most a sliver of a ring left free. The pins that show in an open header stay hidden,
because only its case is drawn. A series that is missing from the list gives no case, even if its
name sounds right, because one maker uses the same leading digits for plugs, coding keys and labels.
Two different numbers on one part give none. The list holds the terminal blocks and the headers for
plugs of the Würth WR-TBL line. A layout can still draw another outline than the maker does, so the
case stays an estimate.

Draw a case in the shape of its type only if that is truer. A push button gets its cap. A flat chip,
a crystal or an inductor gets its shape only if its lands lie where that shape has its contacts. A
slide switch, a round LED, a terminal block and every other drilled part keep a plain case, because
the shape of their type would add a round cap, a surface chip or a port that they do not have. Such
a case hides the same metal with its type as without it.

A footprint can have lands for its part on both faces. Then the place of its 3D model can show that
the part sits on the other face. This counts only if every contact has a surface land with the same
number and net on both faces, and if the footprint has no solder paste on its own face alone. The
model must start within a quarter of the board thickness from the other face and lie turned over or
on its side. A model that stands upright there rises back through the board, as an LED in a cutout
does. The middle of the lands, of the case and of the drawing must all lie on the board, because a
body in a cutout is on neither face. Exactly one visible model may lie that low. If a footprint
shows several, the low one must be the only one that its file name calls a socket, because the
others plug into it. The same model on both faces shows two ways to fit the part, so it settles
nothing.

Such a part gets a case on its new face by the usual rules, and its old face shows bare lands. A
socket for a plug-in part can also get its case from two strokes that run from one of its two lands
to the other, one on each side, because ink stops at a land. A recess at a corner of that outline
stays open. A diode can get the size of the SOD package that its names state. If the case would hide
a contact of another part or reach a target on that face, draw none. A user layer names no face, so
it gives no case there. The side is an estimate and labelled as one. A model on its side does not
prove which way it faces, and a model turned the wrong way in the layout puts the part on the wrong
face. None of KiCad's own footprints has a model this low. The rule rests on three public keyboard
libraries: zzeneg/zzkeeb, ufan/mylib-footprints and diegolhambi/urxin.

The holes of a Cherry MX key switch are evidence of their own, because the maker publishes them with
the size of the housing. Two contacts, a middle hole of 4 mm and perhaps two pegs must all have
their place, and no other hole or land may lie under the housing. The contacts do not match their
own mirror image, so the switch goes in from one face only, and these holes prove the side too. A
footprint with contacts for both faces fits a switch from either, so it gets no case. Nothing else
in such a layout settles the side: one board can serve as the left or the right half of a keyboard.
Holes for an LED also prevent a case, because without the LED its contacts show through the opening
in the housing. A contact of another part under the housing, such as a separate lamp, stays free
through an opening, unless that part is a key switch too. Keyboards often offer two places for one
key. Housings that would run into each other show that, and none of them is drawn, because the file
does not say which place is used. A drawing of the switch goes first. Switches of other types have
other holes. The case may pass the courtyard, because some libraries draw only the cutout of the
switch there. The case is a square block, although a real housing is narrower near the board.

A switch can also plug into a socket on the other face. The importer draws the base of the common
one, the CPG151101S11 from Kailh, from the maker's drawing. Its footprint has the same middle hole,
two holes of 3 mm for the contacts and two lands. The holes prove the face of the switch, and the
lands must all lie on the other face, each in line with its contact and partly outside the base. A
land may hold small vias, and copper under the mask may widen it. The socket is drawn on the face
with the lands, even if the footprint lies on the other one, and the part then says that its side is
an estimate. The switch itself comes and goes, so it is not drawn. Its housing still needs its
place, so another part there prevents the socket too. Lands on both faces leave the side open. So
does the low Choc switch from Kailh, whose holes match their own mirror image.

A Raspberry Pi HAT plugs onto the header of the Pi from above, so its own socket sits on the back.
The importer puts that socket there if the footprint is on the front, names HAT as a whole word and
shows no 3D model. Its 40 drilled pins must form the 2x20 grid with the numbers of a HAT that lies
above its Pi, and its own two mounting holes on the line of the pins must lie 29 mm from their
middle. The board itself must have the size of a HAT: 65 mm wide, with the pins 3.5 mm from one long
edge and centred on it, and at most 56 mm deep. The name, description and tags of the footprint and
the names of its hidden 3D models must have no word for pins, for a board that carries a HAT, or for
the top.

The sizes and the holes follow the "Raspberry Pi HAT Board Mechanical Specification", which gives 56
mm for drilled pins, and the "Raspberry Pi Micro-HAT (uHAT) Board Mechanical Specification". The pin
numbers follow the pin layout under "40-pin GPIO header" in the Raspberry Pi hardware documentation.
The way a HAT plugs in follows the "Raspberry Pi HAT+ Specification". The height is the usual
estimate for a socket, and the side is labelled as an estimate.

A Raspberry Pi of full size and larger carriers have another size than a HAT. A Raspberry Pi Zero
has the same size, holes and pins as a micro-HAT, so only words and a 3D model tell them apart. A
name such as Zero HAT means a HAT for a Zero. If a board of that size carries a HAT on its top, and
its footprint has no 3D model and says only HAT, its socket is drawn on the wrong face.

Reviewed terminal and optical properties follow the SHA-256 of the original STEP bytes. Only
recognition rules are shared across packs. For unfamiliar models, the importer can match isolated
feet to surface pads by geometry. Every foot and pad must have a unique counterpart. The renderer
checks the hit triangle and pad identity. A finish estimate alone never grants probe access.

A module gets a flat board from its drawing only when its own name says it is a module and its lands
run out past the drawn edge on two sides, as castellated contacts do. It gets none if its frames
disagree about a land, or if a hole could take a header pin, because a module on pins stands above
the main board. If one drawn wall crosses its courtyard slightly, the courtyard cuts it off. It also
gets none if the board would cover a second row of its contacts, because a shorter module may be
fitted there. Such a row repeats their numbers, or their pitch and land size. Only a value that
names the longer module settles that. The drawn size, the height and the shield can are estimates.

A module of a documented series gets the size that its maker states, if its name or value gives the
part number and every land lies across the walls of that size at the stated pitch. The list holds
the RFM69W, RFM69HW and RFM9xW radios of HopeRF. A drawn board goes first.

A module on header pins is drawn as a raised board with open air beneath it, never as a flat body.
Its own name must say that it is a module or a development board, and every hole must take a header
pin. The pins form one or two full rows at header pitch, and each row runs along its own wall of a
drawn board. Two rows shorter than seven pins give no board, because a numeric display can also be
called a module and rests on its own case. A drawing no wider than a narrow in-line package gives
none either. A two-digit display that only its part number names has the pins and size of a small
board, so one that is also called a module is drawn wrongly. A pin header that is named after a
board stays a header, if its drawing fits the header that its name states. The word castellated
alone does not state pins, because such an edge can lie flat. A name that says shield, carrier or
wing states a board that carries the module. Outlines that disagree about a pin, or about a contact
of another part, give no board. Two plain headers stay plain headers, unless the designer drew the
board that goes into them.

The value can also say that a part is such a board, if nothing else gave it a body or a type. The
value must end in board, breakout or module. Every other word in it must stand in the name of the
footprint, and one of them must look like a part number. So "SI5351 board" on Maker_Si5351 is a
board, and "Power board" on a plain connector only names what the cable leads to. The pins and the
drawing must pass the same tests, and here the silkscreen counts beside the fabrication layer,
because that layer can show only the header.

A few common boards go by a name of their own. The importer knows the Pro Micro from SparkFun and
the stepper driver carriers from Pololu, with the rows, the pitch and the outline that their makers
publish. The whole name of the footprint must be the name of the board. Its pins must be exactly
those of the board, and an outline of that size must be drawn around them. The board then counts for
any designator, and it goes before the solid case that a drawing around a chip `U1` would give. Any
other word in the name leaves the part without a raised board. So does a value, a description, a tag
or a 3D model, even a hidden one, that names a socket, a header or a generic connector, because then
the connector may be all that is fitted. The holes may be narrower than for other boards on pins, as
in KiCad's own footprint for the carriers.

A qualifying drawing is one plain closed rectangle on a user layer, at any angle, around whole
upright headers at 2.54 mm pitch. The board must stand on all of them, in one of two ways. Two
headers with the same value face each other, each beside its own wall, with rows of equal length and
at least seven pins, and a text inside the outline or that value names a board. Or one header of at
least four pins stands over the middle of a wall, and its value names a display, module or board. A
text on the board is not enough for a single header, because it can mark a place that is left empty.
Silkscreen and fabrication outlines do not count, because they also frame groups of parts.

A name counts only if every word in it is known, because one more word can make it the name of a
cable or a signal. Only spaces, hyphens, underscores and dots may part the words, and any letter
outside ASCII refuses the name. So most names are missed. For two headers, a text or their shared
value is also refused if another fitted part anywhere on the board goes by it. Such a part has the
make or the chip of that name in its own value, footprint name or model file name. If the name has
neither, its kind of board counts. One name that is not refused is enough.

A drawing gives no board if it leaves the main board. It also gives none if it follows the edge or a
cut-out all the way around: all four walls lie less than 12 mm from it, and the largest and the
smallest of these margins differ by less than 5.08 mm. Equal drawings that together fill over half
of the main board are a panel. Qualifying drawings that compete for a header or for the same space
give no board, in any order.

A drawn wall is only roughly right. If it crosses a pad of a fitted part, it moves in until it
clears the pad. If it would then move more than 2.54 mm or reach the plastic of its header, or the
board would no longer qualify, draw no board.

A board hides the parts beneath it, and the import cannot know which parts a real board would cover.
So after its walls have moved, a drawing gives no board if the body or a pad of any other fitted
part on that face lies beneath it. Only an upright header may, because its pins carry the board.
This also refuses real boards with small parts, test pads or plated mounting holes beneath them.

This rule rests on one known layout, so treat it as a guess. A named box around two alike headers
that only belong together looks the same as a board and is drawn wrongly. So is a board that the
designer planned but nobody fitted. The header stays drawn beneath the board, because its plastic
still covers its contacts. One header shows the board, so the pins of the other end below it.

To bound the work for a hostile layout, over 10,000 strokes or 100 rectangles on all user layers
together give no board at all, and neither does a main board with over 10,000 edge points. If over
1,000 texts name a board, none of them counts. A drawing whose walls must move 50 times or more
gives no board.

A raised board removes, moves and flags nothing beneath it. It blocks the view and the probe from
straight above, as the real board does. From an angle, a probe reaches every contact in free sight.
The pins of the module keep their pad IDs on the rear face and at their foot. The pin ends above the
raised board are drawn, but like all inferred pins they give no contact.

The layout does not state the height. KiCad's models show such boards 2.54 mm above the main board
on soldered headers. A socket of 8.5 mm adds to that, for about 11 mm. The estimate is the socket,
because parts under a module can be taller than 2.54 mm. The plastic around the pins is not drawn,
because it is unknown which kind is fitted. A lower real board hides more from the side than the
drawing does. A moulded module that rests on its case and whose name still says module is drawn
wrongly.

A DIP socket shows its chip if the value of the part names one. KiCad's own models show the socket
empty, so the value is the only sign. The chip is drawn if the part is a regular DIP socket without
a model or a lever, its designator starts with U or IC, its value is the number of a chip, and the
footprint draws exactly one chip between the rows of the socket, as long as its rows. A socket is
otherwise drawn empty.

A value is the number of a chip only if it starts with a listed prefix, such as TL, LM, 74HC or PIC,
and goes on with the digits that makers use behind that prefix. A package or speed code may follow,
but not a word that says that the part is not fitted. The list holds the prefixes of chips that are
sold in a DIP. Other chips behind the same prefix pass too, and so does a short word joined to the
number. A list of words to refuse never ends, because order codes of sockets and names of modules
look like chip numbers: SA143000, DS1009-14 and STM32F103. So prefixes that sockets or modules share
stay out, unless the digits tell them apart, as in DS1307. Chips that are not on the list are
missed, and so are bare numbers such as 4017.

The value of a module that is named after its chip, such as MAX7219, still gives a chip. A socket
that was sold empty also looks the same in the layout. So the chip is an estimate.

The chip has the drawn size and stands on the socket. Both heights are estimates. The socket alone
decides which contacts are covered and where solder lies, so a chip opens and moves none. It blocks
the view as a real one does. Its legs give no contact, like all inferred pins.

Both faces use one board coordinate system, and a through-hole contact keeps the same pad ID on both
faces, unless other pads overlap it. Where pads of one part overlap, they are one terminal if they
share a net and a number. If they have no net, the number is enough, because KiCad gives pads of one
number in one footprint the same net. A pad without a number joins the numbered pad on its net. The
pick names one pad for the overlap: numbered before unnumbered, then plated before surface, then the
smallest. So an unnumbered plated hole under a numbered surface pad takes that pad's ID on the face
that has it, and its own ID on the other face. Both IDs are on one net, so a reading is the same.
The pick names none if the overlapping pads can be different terminals, even on one net. Estimated
package dimensions and lighting never change board data or electrical behavior.

Two workers paint the artwork of the two faces while the page builds geometry. They open while the
board loads, so that their script does not add a second wait on a slow network. When a worker fails,
the page paints with the same code, so a browser without workers shows the same board later. The
painted bytes stay in main memory for a restored WebGL context.

## Consequences

All board views share one rendering stack and one picking model. 2D drawing in three.js needs more
setup than a canvas library.

## Alternatives considered

A 2D canvas library for the boardview and three.js for 3D would need two picking and highlight
models.
