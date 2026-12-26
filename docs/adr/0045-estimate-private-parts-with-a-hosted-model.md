# ADR 0045: Estimate private parts with a hosted language model

**Date**: 2026-12-25\
**Status**: Accepted

## Context

A KiCad layout often names a part without saying what it looks like. Rules cannot turn a name such
as a module or a socket type into a kind and a size, and new boards did not gain from more rules. A
language model often can, because it knows many real parts.

On 50 boards that we already knew, a hosted model that saw one footprint at a time raised the boards
that pass from 10 to 31 without any correction. Those boards informed its instructions, so this is
not a blind result. It also hid more probe contacts that should show.

## Decision

Let a hosted language model estimate the parts of a private board, if the user agrees first. Before
sending anything, say which company gets the data and what it gets. Without a yes, use the rules.

Send only what identifies a part: the footprint's name, description, values and fields, pads, part
drawings and the names of its 3D models. Never send the layout, its nets, its file name or the
user's account. Leave out paths and fields that do not describe the part, because they can name a
person. Other notes go as they are written, so tell the user that before they agree.

Ask about each footprint in its own request. Text in one footprint then cannot change the answer for
another.

Stop at a daily limit in dollars. Set aside the most that a request can cost before it goes out, so
many requests at once cannot pass the limit together. Without a key or a command the AI is off.

Someone who runs secondbench on their own computer, only for themselves, can use the `claude`
command that they are signed in to. Their subscription then pays. Never use a login this way for
anyone else, because Anthropic does not allow it. A server for others needs a key. Never read or
store the login. Start the command without tools, settings or files, because the board's text is
untrusted. Count its use at the price of a key, so the same limit also protects the subscription.

The file marks single parts as not placed. Apply that mark to each part here and never send it,
because parts that share a footprint can differ.

The server sends the request, never the import container, which keeps no network and no secrets. All
text from the layout is untrusted, and so is the answer. Accept only a known kind, a size within
limits, a side and whether the part is fitted. Drop everything else.

Label such a body in the inspector as an AI estimate. Its leads follow the careful rules for
estimates in [ADR 0044](./0044-ask-about-parts.md), because its kind can be wrong. A correction from
the user always wins, and starts from the board as imported, not from the AI's body.

## Consequences

More boards look right at once, and the user has fewer parts to correct. Each new footprint costs
money, and part data leaves our server. The model can be confidently wrong, so the page still asks
about the parts that matter most.

With a personal subscription, the owner's own privacy settings decide how long Anthropic keeps the
data and whether it may train on it.

## Alternatives considered

A small classifier costs far less, but can only choose among sizes we list. The best one passed 13
of the same 50 boards. An open classifier that runs on our own computer passed at most one without
training on our data.

Sending many footprints in one request gives the model more context, but the same 50 boards did not
gain from it. It would also let one footprint's text change the others, and any change to the board
would need a new answer for all of it.
