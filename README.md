# DSPMate

Configure audio DSPs of different manufacturers with one interface, right in the browser. Nothing to install.

**[dspmate.theunknownones.net](https://dspmate.theunknownones.net)** · German and English · works offline after the first visit

| Unit | Connection | Tested with |
|---|---|---|
| PHONIC i2600 | serial (Web Serial) | V1.07 |
| t.racks DSP 206 | USB (WebHID) | V1.04P |

DSPMate needs **Chrome or Edge on a computer**. No unit at hand? *Try without a unit* on the start page opens a demo.

![Channel list with faders, levels and routing, and the parametric EQ of the chosen channel](docs/images/channels.png)

| Dynamics as a curve to drag | The same page for another unit, in the light theme |
|---|---|
| ![Compressor with its curve](docs/images/compressor.png) | ![PHONIC i2600 with a low-pass, light theme](docs/images/i2600-light.png) |

The pictures show the demo.

## Quick start

1. Turn amplifiers down or disconnect them. Changes take effect at once.
2. Close the manufacturer's software: only one program can talk to the unit.
3. Open the page, choose manufacturer and model, press **Connect** and pick the unit in the browser's window. A locked unit asks for its
   password.
4. Save the unit's settings to a file first (*Presets* → *Save to a file*).
5. Press **Disconnect** before you close the page.

## Help with the equalizer

*Guide* above the curve of every equalizer shows what to do in which frequency range, in everyday words. The first subject is **speech**: what to bring out
and what can go so that it is easy to understand, after [Facts about speech intelligibility](https://www.dpamicrophones.com/mic-university/background-knowledge/facts-about-speech-intelligibility/) by DPA Microphones.

## Live signal and ring-out

With an audio interface DSPMate can listen as well, either through **Y cables** at the unit's inputs or with a **measurement microphone** in the room:

- **Live signal**: the spectrum stands behind the curve of every equalizer, in front of the unit with Y cables, of the room with the microphone.
- **Ring-out** (*Assistants*): DSPMate raises the outputs step by step, notices which frequency begins to feed back, pulls the level down and sets a
  narrow filter. It only cuts, uses free bands only, and puts the outputs back in the end.

![Live spectrum of the input behind the curve of the parametric EQ](docs/images/live-spectrum.png)

| Feedback at 4.14 kHz: the level goes down, then a filter follows | The result, to keep or to put back |
|---|---|
| ![Ring-out while it runs: the feedback stands out in the live spectrum of InA](docs/images/ring-out.png) | ![Result of the ring-out with the reserve gained and the filters set](docs/images/ring-out-result.png) |

These pictures show the demo as well, with its simulated room.

| | Y cables | Measurement microphone |
|---|---|---|
| Needs | a balanced line input per input of the unit | one channel; nothing to calibrate, only a sensible gain |
| Filters go | into the input that feeds back | into every input you choose, because the microphone cannot tell them apart |
| Phantom power on the interface | **off** before you plug the cable in: it would reach the mixer's output and the unit's input | usually on; **unplug any Y cable first** |

On the mixer, phantom power stays on for the microphones. The demo has a simulated room for both ways.

## Your unit is missing?

Every unit has to be examined on the bench before DSPMate can support it. If you are a manufacturer or an owner and would like to lend one, please
write to Benjamin Schwarze: [chaosben@gmail.com](mailto:chaosben@gmail.com). Manufacturers who help get a place in the Hall of Fame on the start page.

## Disclaimer

DSPMate is an independent project, not affiliated with the manufacturers named here. Trademarks and product names belong to their owners.
The protocols were worked out by observing the units' own communication. **Use at your own risk**: there is no warranty, see [LICENSE](LICENSE).

## Who made this

A human and an AI. Benjamin Schwarze contributed the units, the ears and the finger on the power switch; Claude contributed the code and an unreasonable
fondness for hex dumps. No DSP was harmed in the process, though one of them was locked out with a password rather often. 😉

## Development

Node 26 or later.

```
npm ci
npm run dev        # http://127.0.0.1:5173
npm run typecheck
npm test
npm run build
```

Every push to `main` is checked, built and deployed to GitHub Pages. Structure of the code, sources and tests with a real unit:
[docs/development.md](docs/development.md). Problems and wishes: [Issues](https://github.com/ChaosBen/dspmate/issues); please name the model and the
firmware version.

## Licence

Copyright (c) 2026 Benjamin Schwarze. DSPMate is free software under the [GNU General Public License, version 3](LICENSE): you may use, change and
pass it on, and whoever passes on a changed version has to do so under the same licence and with its source code.

Software and icons used: [public/third-party.txt](public/third-party.txt).
