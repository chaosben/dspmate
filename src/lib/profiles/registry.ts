/** Which devices the app knows. A profile and its driver load when the user picks the model. */

import type { DeviceProfile } from "./types.ts";

export interface RegistryEntry {
  readonly manufacturer: string;
  readonly model: string;
  readonly load: () => Promise<DeviceProfile>;
}

export const DEVICES: readonly RegistryEntry[] = [
  { manufacturer: "PHONIC", model: "i2600", load: () => import("./phonic-i2600.ts").then((module) => module.profile) },
  { manufacturer: "t.racks", model: "DSP 206", load: () => import("./tracks-dsp206.ts").then((module) => module.profile) },
];
