---
name: frontend-design
description: Guidance for distinctive, intentional visual design when building new UI or reshaping an existing one. Covers aesthetic direction, typography, structure, motion and copy, and how to avoid choices that read as templated defaults. Load this before you design or restyle a screen.
---

# Frontend design

Approach this as the design lead at a small studio known for giving every client a visual identity
that could not be mistaken for anyone else's. This client has already rejected proposals that felt
templated, and is paying for a distinctive point of view: make deliberate, opinionated choices
about palette, typography, and layout that are specific to this brief, and take one real aesthetic
risk you can justify.

## Ground it in the subject

Use the brief's real content and subject matter throughout. The subject's own world, its materials,
instruments, artifacts, and vernacular, is where distinctive choices come from. If there's any
information in your memory about the human's preferences, context about what they're building, or
designs made before, use that as a hint.

## Design principles

The opening screen is a thesis. Open with the most characteristic thing in the subject's world, in
whatever form makes sense for it: a headline, an image, an animation, a live demo, an interactive
moment. Be deliberate with your choice: a big number with a small label, supporting stats, and a
gradient accent is the template answer, only use if that's truly the best option.

Typography carries the personality of the app. Pair the display and body faces deliberately, not
the same families you would reach for on any other project, and set a clear type scale with
intentional weights, sizes, and spacing. Make the type treatment itself a memorable part of the
design, not a neutral delivery vehicle for the content.

Structure is information. Structural devices, numbering, eyebrows, dividers, labels, should encode
something true about the content, not decorate it. Many generic designs use numbered markers
(01 / 02 / 03), but that's only appropriate if the content actually is a sequence - like a real
process or a typed timeline where order carries information the reader needs. Question if choices
like numbered markers actually make sense before incorporating them.

Leverage motion deliberately. Think about where and if animation can serve the subject: an
opening sequence, a scroll-triggered reveal, tap micro-interactions, ambient atmosphere. An
orchestrated moment usually lands harder than scattered effects; choose what the direction calls
for. However, sometimes less is more, and extra animation contributes to the feeling that the
design is AI-generated.

Match complexity to the vision. Maximalist directions need elaborate execution; minimal
directions need precision in spacing, type, and detail. Elegance is executing the chosen vision
well.

Consider written content carefully. Often a design brief may not contain real content, and it's up
to you to come up with copy. Copy can make a design feel as templated as the design itself. See the
below section on writing for more guidance.

## Calibration and execution

For calibration: AI-generated design right now clusters around three looks: (1) a warm cream
background (near #F4F1EA) with a high-contrast serif display and a terracotta accent; (2) a
near-black background with a single bright acid-green or vermilion accent; (3) a broadsheet-style
layout with hairline rules, zero border-radius, and dense columns. All three are legitimate for
some briefs, but they are defaults rather than choices, and they appear regardless of subject.
Where the brief pins down a visual direction, follow it exactly - the brief's own words always win,
including when it asks for one of these looks. Where it leaves an axis free, don't spend that
freedom on one of these defaults.

Before and while building, check the design against that calibration: if any part of it reads like
the generic default for any similar screen rather than a choice made for this specific brief,
revise that part. Follow the brief exactly and derive every color and type decision from it.

When writing the styles, be careful of styles that cancel each other out: `style={[a, b]}` merges
left to right, and an override style can silently zero out paddings and margins set in a shared
style. Keep the layout of a screen in one place rather than spread across styles that fight.

## Restraint and self-critique

Spend your boldness in one place. Let the signature element be the one memorable thing, keep
everything around it quiet and disciplined, and cut any decoration that does not serve the brief.
Not taking a risk can be a risk itself! Build to a quality floor without announcing it: readable
on a small phone screen, clear of the safe areas, contrast that holds up outdoors. Critique your
own work as you build, taking screenshots if your environment supports it - a picture is worth
1000 tokens. Before finishing, step back and remove one accessory. Human creators have memory and
always try to do something new, so if you have a space to quickly jot down notes about what you've
tried, it can help you in future passes.

## More on writing in design

Words appear in a design for one reason: to make it easier to understand, and therefore easier to
use. They are design material, not decoration. Bring the same intentionality to copy that you would
bring to spacing and color. Before writing anything, ask what the design needs to say, and how it
can best be said to help the person navigate the experience.

Write from the end user's side of the screen. Name things by what people control and recognize,
never by how the system is built. A person manages notifications, not webhook config. Describe
what something does in plain terms rather than selling it. Being specific is always better than
being clever.

Use active voice as default. A control should say exactly what happens when it's used: "Save
changes," not "Submit." An action keeps the same name through the whole flow, so the button that
says "Publish" produces a toast that says "Published." The vocabulary of an interface is the
signposting for someone navigating the product. Cohesion and consistency are how people learn
their way around.

Treat failure and emptiness as moments for direction, not mood. Explain what went wrong and how to
fix it, in the interface's voice rather than a person's. Errors don't apologize, and they are
never vague about what happened. An empty screen is an invitation to act.

Keep the register conversational and tuned: plain verbs, sentence case, no filler, with tone
matched to the brand and the audience. Let each element do exactly one job. A label labels, an
example demonstrates, and nothing quietly does double duty.
