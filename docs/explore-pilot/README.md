# Explore pilot

Explore has two views: Resources (the default) and Activity. The topic selector
offers Nature, Stories, and Science & making. Switching language or topic keeps
the selected view. Books remain in the Library.

Each topic has two illustrated resource cards. Opening a card reveals a short
English/Vietnamese introduction and question before a clearly labelled external
link. The six original illustrations are not provider screenshots; see
[artwork provenance](./provenance.md).

Each topic also has one activity with materials, three short steps, and a
completion prompt. It works without friends being online or signing in.
Activity state lives only in React memory and resets when the page unmounts or
reloads. Completing an activity does not save a learner record or award points.
Explore does not fetch the catalogue, reading history, or saved interests.

## Pilot walkthrough

1. Ask a child to choose a topic and open a picture that interests them.
2. Ask them to find Activity, check the materials, and try the three steps.
3. Ask them to finish and return to Resources without prompting which button.
4. Observe hesitation, language comprehension, and whether the activity feels
   interesting. Gather feedback with the pilot facilitator.

Most linked resources are in English and are labelled accordingly. PhET has a
Vietnamese link. Local introductions and activity instructions support both
languages. External sites need an internet connection.

## Validation

Use `npm test`, `npm run lint`, `VITE_APP_MODE=demo npm run build`, and the
Playwright journeys. The Explore journeys cover resource links, activity
completion, topic/view preservation, English/Vietnamese accessibility, loaded
activity images, and absence of catalogue/private-reading requests.

The existing broader browser suite includes stale expectations on official
commit `cac95e6`: Autumn palette tokens, Together at `/community`, staff dashboard
metrics, and the previous book-card structure. Representative failures were
reproduced in a separate unchanged checkout before this integration. These
unrelated tests have not been disabled or rewritten as part of the pilot.
