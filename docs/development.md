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
| `audio/` | the browser's audio inputs and outputs |
| `assistants/` | guided automatics on top of `session/` and `analysis/`; `room.ts` is the simulated room of the demo and the tests |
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

- **Ring-out**: tried with one loudspeaker and a Y cable at the DSP 206, where one frequency rang; not yet with a measurement microphone, at the i2600, or with several microphones. Start with a wanted reserve of 3 dB, low volume and a hand on the mixer.

The first two end in a report that can be saved and attached to an issue. It is the most useful thing to send about a firmware version not tested yet.

What is known of the two units:

- **PHONIC i2600**: closing the page without *Disconnect* leaves the unit's panel locked until a key is pressed there. It reconnects by itself
  after a pulled cable.
- **t.racks DSP 206**: it locks itself at every power-on; the factory password is `1234`. After a pulled cable it has to be selected again,
  because it has no USB serial number and Chrome forgets its permission. It may not answer a connection made right after a disconnect, so the
  app waits a second.
- A minimised window slows the level meters to one reading a second. The connection holds.

`?anyport` in the address (before a `#`) offers every serial port instead of the i2600's kind of adapter only.

## How the ring-out works

`assistants/ring-out.ts` is a state machine that `tick` moves on, some 25 times a second. It holds every block of the unit while it runs, so nothing else
can change it, and all its changes are one undo step.

1. The outputs rise by 1 dB, by 0.5 dB while a tone is already growing, and the assistant listens after each step.
2. `analysis/ringing.ts` follows every narrow tone. One that stays on its frequency, grows evenly and has no overtones is a suspect.
   Where the sound is delayed on its way, feedback grows by a few dB a second only; so the assistant waits while something keeps rising, and listens for 10 s at the end.
3. The level goes down by 6 dB at once. A tone that dies away then came from the loudspeakers and gets a cut of 3 dB; the next time it is made deeper, down to
   −12 dB. If that is not enough, a second narrow filter joins it, 18 dB together at the most; only when no band is left is the first one made wider. Another tone a few percent away takes no band of its own: the filter is fitted anew, so that it brings each of its tones down far
   enough with the least loss around them. Further apart one wide cut would cost more sound than two narrow ones, so that is done, up to a sixth of an octave,
   only when no band is left. A tone that goes on sounding, even with the outputs 6 dB below their start level, is somebody's note and is spared. The cut goes to the input
   where the tone is strongest, and to others only where it stands out as a narrow peak too: speech may be just as loud at that frequency.
4. With a measurement microphone everything the loudspeakers play gets quieter when the outputs go down, a held note too. So a tone counts as feedback there
   only if it falls by 6 dB more than the outputs did, or vanishes among the other sounds. The microphone cannot tell the inputs apart: the cut goes into all chosen ones.
5. If it keeps growing even then, the inputs are muted and the run ends.
6. At the end, with the outputs back at their start level, the filters move to the bands where one looks for them: rising in frequency, around the bands that were
   in use before, which stay where they are. If the system rang at the start level already, the outputs go down by 6 dB for that moment.

There are two goals. *A certain reserve* raises up to that many dB and sets what filters it takes. *As much as possible* raises up to 12 dB, but before each
filter `analysis/tone-change.ts` computes what the assistant's own filters would do to the sound, third by third. A filter beyond the limits for speech or music
(`SOUND_LIMITS`) is not set; the assistant then goes 1 dB below the level at which it rang, listens there for 10 s, and reports that level once it has stayed
quiet. It ends the same way when the bands run out. The reported reserve is good to about half a dB: closer to the limit a tone grows too slowly to be noticed.

The start levels are kept in the browser's storage during a run. If the link breaks, the next connection to the same model lowers the outputs first.
All limits stand in `RING_OUT` and `RINGING`. They were chosen with simulated signals.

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
