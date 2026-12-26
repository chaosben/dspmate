# Developing DSPMate

A static Svelte 5 app in TypeScript for Chrome and Edge. It reaches the PHONIC i2600 over Web Serial and the t.racks DSP 206 over WebHID.
No server is involved.

```
npm ci
npm run dev        # http://127.0.0.1:5173
npm run typecheck
npm test           # runs without a unit
npm run build
```

*Try without a unit* on the start page opens a demo of either model: the real driver, with a made-up unit behind it.

## Structure

The layers in `src/lib`, from the inside out. An inner layer knows nothing of an outer one.

| Directory | Content |
|---|---|
| `catalogue/` | parameters, block types, constraints and the canonical state: what a setting *is*, independent of any unit |
| `protocol/` | one **driver** per unit: frames, checksums, scaling, and which requests turn one state into another. Pure functions |
| `profiles/` | one **profile** per model: channels, blocks, ranges, presets, transports. Pure data; `registry.ts` lists them |
| `transport/` | bytes in and out: Web Serial, WebHID, replay for tests |
| `session/` | an open connection: queue, re-reading, undo, reconnecting; also the settings file and its transfer between models |
| `analysis/` | audio samples in, findings out |
| `ui/` | Svelte components, generated from profile and state; all texts in `messages.ts` and `labels.ts` |
| `bench/` | remote control of the page, development server only |

Rules worth knowing before a change:

- **The interface knows no model.** Whatever differs between units belongs in the profile or the driver, not in an `if` in a component.
- **Values are canonical** above the driver: dB, Hz, ms, Q. Raw bytes exist only inside `protocol/`.
- **The app sends only what the manufacturer's own software was seen sending.** Nothing is invented, because the unit is real.
- Where a source contradicts another, the profile keeps the competing readings under `contested`.
- Every text exists in German and English; the compiler checks it.

A new unit needs a driver (`protocol/driver.ts` says what it has to offer), a profile and a line in `profiles/registry.ts`.

## Where the protocol facts come from

The protocols were worked out by recording what the manufacturers' software and the units say to each other. Manuals, recordings and analysis
notes are not part of this repository, but comments, tests and profiles name them, so that each fact can be traced by the author:

| Reference | Meaning |
|---|---|
| `2026-10-01_22`, `captures/…`, a bare `_22` | a recording: day and running number |
| `manual.md`, `[Manual p. 12]` | the manufacturer's manual |
| `parameters.md`, `frames.md`, `open.md`, `history.md` | the analysis notes |
| `H12`, `A35`, `I-6` | a hypothesis, or a contradiction in a manual, numbered in those notes |
| `verified`, `probable`, `manual`, `guess`, `unknown` | how sure a fact is; `verified` was seen in at least two recordings |

The tests quote the recorded bytes themselves, so they need none of these files. If you want to know what is behind a reference, please open an issue.

## Testing with a real unit

**Switch amplifiers and loudspeakers off or disconnect them first.** Both tests change levels.

- **Acceptance run**: open the page with `#acceptance` at the end of the address. It sets every writable field to its ends, its middle and
  every named value, reads the unit back and compares, then restores the start state and proves it over a new connection. It saves a settings
  file first, which is the way back if the link is lost. Outputs go to full level and the test tone may run. Presets are not touched.
- **Audio check**: open the page with `#audio`. With an audio interface looped through the unit it measures whether the browser leaves the
  signal alone and how loudly a change of a setting clicks. Phantom power and direct monitoring off.

Both end in a report that can be saved and attached to an issue. It is the most useful thing to send about a firmware version not tested yet.

What is known of the two units:

- **PHONIC i2600**: closing the page without *Disconnect* leaves the unit's panel locked until a key is pressed there. It reconnects by itself
  after a pulled cable.
- **t.racks DSP 206**: it locks itself at every power-on; the factory password is `1234`. After a pulled cable it has to be selected again,
  because it has no USB serial number and Chrome forgets its permission. It may not answer a connection made right after a disconnect, so the
  app waits a second.
- A minimised window slows the level meters to one reading a second. The connection holds.

`?anyport` in the address (before a `#`) offers every serial port instead of the i2600's kind of adapter only.

## Remote control

With `?remote` in the address the page of the development server can be operated from the same computer, for tests without clicking. The build
does not contain it.

```
curl -s -X POST -H 'x-dspmate-remote: 1' http://127.0.0.1:5173/__remote -d '[
  {"do":"connect","model":"i2600"}, {"do":"wait","for":"open"},
  {"do":"set","name":"Out 1 Gain","nth":0,"value":"-1"}, {"do":"wait","for":"settled"},
  {"do":"state","paths":["out.0.gain"]} ]'
```

The steps (`Step` in `src/lib/bench/remote.ts`) operate the page's own controls by their accessible names, in the page's language; `look` lists
them. The list ends at the first step that fails. A write is as real as a click. The first connection has to be made by hand, because the
browser opens its device picker only for a real click; keep a single page with `?remote` open.
