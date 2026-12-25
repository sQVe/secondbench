# ADR 0044: Ask the user about parts instead of adding rules

**Date**: 2026-12-24\
**Status**: Accepted

## Context

A KiCad layout often does not say how big a part is. The importer estimates bodies with rules, but
each new set of boards brings footprints that no rule covers. In two blind trials on new boards, the
rules gave 56% and 64% of the bodies right. More rules fixed the boards at hand and little else.

A wrong or missing body also gives wrong probe contacts, because a body hides the metal beneath it.

## Decision

Anyone may open a private board, and nobody has to answer a question first. Only someone who has the
board or knows its parts can correct them. So offer to open the board with estimates first, and to
check the parts second. Say that a wrong body can make the probe name the wrong contact.

Ask about the footprints whose bodies matter most, and show three at first. Rank them by size, count
and how often that kind of estimate is wrong. The user can give the kind, size and side of a part,
or say that it is not fitted. One answer covers every part with that footprint. The user can always
skip.

After an AI has looked at the parts, as
[ADR 0045](0045-estimate-private-parts-with-a-hosted-model.md) allows, ask in another way. Show at
most three questions, only about parts that the AI is less than 90% sure of, and only what anyone
can see on the board. Mark the places on a picture of the board. Ask whether a part is fitted there.
Where the AI sees a header, a plug or a socket, ask instead which of them it is, with a picture of
each. Every question has "I can't tell". Pins in a frame count as a socket, because that is how
connectors for a cable look and what the AI most often gets wrong. Leave out a footprint that sits
on both faces, because one answer would also cover parts that the picture does not show. Leave out a
part that the AI removed and that has no body in the file, because "Yes" could not bring it back.
Never ask for a size here. A kind from the user keeps the size that the AI estimated, and the
inspector says so. Offer the questions about kinds and sizes under "Advanced".

Mark each body that the AI is less than 90% sure of on the open board, with a dashed outline in
Boardview and a note in the inspector. Keep the mark if the user gave only the kind, because the
size can still be wrong.

Take the risk of each kind of estimate from the known boards, not from a guess. A body of unknown
kind is wrong most often. Then come parts with no body that have two contacts or more, or are 10 mm
or longer without a drilled contact, and then parts marked as not fitted. A drilled part, or a body
whose size differs from the fabrication drawing, is wrong about one time in four. Other bodies and
single small lands are rarely wrong.

Let the user pick the body from the outlines that the file already holds: the fabrication drawing,
the silkscreen, the courtyard less an estimated 0.25 mm on each side, and the box around the
contacts. The body then lies where that outline lies. Offer them only once the user has said what
the part is, and pick none beforehand, because an outline can show something else than the body. The
user can still type a size.

Also ask about a part that would otherwise be missing without a word: one without pads that has an
outline, such as a display, and one that the file marks as not fitted. Ask only if it is 10 mm or
longer. On 50 known boards, all smaller outlines without pads were empty, and three of 45 smaller
marked parts were fitted. If a marked part shares its footprint with fitted ones, an answer leaves
it as it is, because one answer can't hold for both.

Resistors, capacitors and inductors can share one footprint. There, a part with two contacts named
R, C, L or FB keeps the kind of its name, and the answer gives its size and side. An answer that it
is a part with wires still holds, because that is a shape and not a kind. Do not ask for each kind,
because the file already tells them apart. Say in the inspector where the kind comes from.

A file cannot say whether a pin header stands in a bare row of holes. Ask that for all such rows in
one list, with one tick for each footprint. The holes give the size, so the user measures nothing.
Such a header stands on its holes, wherever the outline lies.

Treat an answer as final. Apart from such a name, nothing may override it. Label it in the inspector
as coming from the user. Never fill in an unanswered question silently.

Unless the user picks an outline, the body keeps the middle of its outline. If it would then lie
further from all contacts than its own size, it goes over them, because such an outline shows a
whole board around a small part.

An answer also settles the leads. A socket, plug, switch, header, array or LED with more than two
contacts gets a foot on each contact land that runs out past its wall. A header as large as its
holes ask for, and standing on them, gets upright pins. An estimate must be more careful, because
its kind can be wrong.

Do not remember answers for other boards. Two libraries can use one name for different parts, so a
remembered answer can be wrong without the user noticing.

Add an importer rule only for a fault in how the file is read, not for one more kind of part.

When a trial reports results with answers, publish the results without them beside it.

## Consequences

On the 30 boards of the third trial, perfect answers to five questions per board raise right bodies
from 68% to 92%. Those boards also informed the ranking, so this is not a blind result, and real
answers will be worse. The user has to know or measure their parts.

On ten new boards, chosen after the code was fixed, seven reached 90% of bodies and of body area
with at most three perfect corrections. Two did without any. Right bodies rose from 83% to 96%.
Leads stayed at 89%, and nine of 164 probe points were still wrong or missed. Seven was the lowest
number that counted as a success, so the gain is real but the margin is thin.

With measured risks, 31 of the 50 known boards pass after perfect answers to the first three
questions shown, instead of 26, and 35 instead of 32 after five. After three, missed contacts fall
from 16 to 13 and wrong ones rise from 9 to 10. The risks come from the same boards. A simpler count
that took them only from other groups of boards also gained, by four boards and two. If only
questions that need an answer count, three answers give 35 boards instead of 36.

The known boards still had 12 wrong probe contacts with three corrections. Ticks for the headers and
one fix to a body leave six. In three of those the reference itself is wrong. The other three lay in
openings of estimated cases, so such a case now covers every contact beneath it, as
[ADR 0031](0031-one-threejs-renderer.md) says. On 50 known boards that took the wrong contacts from
15 to 7 and the missed ones from 9 to 13. A wrong contact teaches something false, and a missed one
only hides a place to measure.

On a second set of ten new boards, six passed, one fewer than the test needed. Right bodies rose
from 89% to 97%, but body area only to 78%, because a few large parts were missing or had no known
size. That led to the questions about missing parts.

Nobody has watched a user answer these questions yet. The owner tried them and could not tell which
kinds and sizes to give, which led to the questions about what anyone can see.

On the 50 known boards with answers from an AI, it was less than 90% sure of 31% of the footprints,
and they held 80% of its mistakes. Among the first three such footprints per board, the mistake that
a user can see was most often a part that is not there. Header and socket were the kinds that it
mixed up most.

Right answers to these questions gain little. On the 47 boards that could be measured, no more of
them pass, still 31. Missed contacts fall from 23 to 16, and wrong ones from 7 to 6. The other
mistakes are sizes, which most people cannot see, or lie in footprints that the AI was sure of.

## Alternatives considered

More footprint rules would need no input from the user, but new boards did not gain from them.

Matching parts to KiCad's 3D models would help few parts, because most layouts name no model that is
available.

Correcting parts on the open board would show each part in its place. It needs a renderer that can
change a board while it is open, so watch users first.
