/**
 * The app's own settings file: the canonical state of one unit as JSON, with a description of the blocks it
 * was written from, so that it stays readable where the model is not known. It carries no raw bytes and nothing
 * that could be a password; it is not the format of a manufacturer's tool.
 *
 * New functions are added entries: a missing one leaves the unit as it is, an unknown one is named and skipped.
 * The version rises only when an existing entry changes its meaning.
 */

import { BLOCK_TYPES, PARAMETERS, type BlockTypeId, type BlockValues, type CanonicalState, type Constraint, type ParamId, type Sentinel, type Value } from "../catalogue/index.ts";
import type { AnyDriver } from "../protocol/driver.ts";
import type { DeviceProfile, MatrixSource } from "../profiles/types.ts";
import { describedBlocks } from "../profiles/walk.ts";

const FORMAT = "dspmate-settings";
const VERSION = 2;
/** The format before the renaming; it had no description. */
const FORMER = { format: "dspconfig-settings", version: 1 };
/** JSON has no infinity; no text field can hold this many characters. */
const INFINITE = "∞ (infinite)";

/** What has to be known about a unit to make sense of its settings, all of it by path. */
export interface SourceDescription {
  readonly inputs: number;
  readonly outputs: number;
  readonly sources: readonly MatrixSource[];
  readonly blocks: Readonly<Record<string, SourceBlock>>;
}
export interface SourceBlock {
  readonly type: BlockTypeId;
  /** Centre in Hz of a band whose frequency is fixed. */
  readonly centre?: number;
  /** Field → the values that mean something of their own, such as "off". */
  readonly sentinels: Readonly<Record<string, readonly Sentinel[]>>;
}

export type FileProblem = "not-a-settings-file" | "newer-version";
export type ReadFile =
  | { readonly kind: "same-model"; readonly state: CanonicalState; /** Entries this model does not have. */ readonly ignored: readonly string[] }
  /** `description` is missing in files of the former format. */
  | { readonly kind: "other-model"; readonly manufacturer: string; readonly model: string; readonly state: CanonicalState; readonly description?: SourceDescription }
  | { readonly kind: "problem"; readonly problem: FileProblem };

const centresOf = (profile: DeviceProfile): ReadonlyMap<string, number> => {
  const sides = [["in", profile.topology.inputs], ["out", profile.topology.outputs]] as const;
  return new Map(sides.flatMap(([side, strips]) => strips.flatMap((strip, n) => strip.chain
    .flatMap((slot) => (slot.kind === "block" ? [slot] : slot.members.flatMap((member) => member.blocks)))
    .flatMap(({ id, items }) => (items?.centres ?? []).map((centre, band) => [`${side}.${n}.${id}.${band}`, centre] as const)))));
};
const sentinelsOf = (constraint: Constraint): readonly Sentinel[] => ("sentinels" in constraint ? (constraint.sentinels ?? []) : []);

export function describe(profile: DeviceProfile): SourceDescription {
  const centres = centresOf(profile);
  const { inputs, outputs, routing } = profile.topology;
  return {
    inputs: inputs.length, outputs: outputs.length, sources: routing.sources,
    blocks: Object.fromEntries(describedBlocks(profile).map(({ path, type, fields }): [string, SourceBlock] => {
      const centre = centres.get(path);
      const sentinels = Object.fromEntries(Object.entries(fields).flatMap(([name, constraint]) => (sentinelsOf(constraint).length === 0 ? [] : [[name, sentinelsOf(constraint)]])));
      return [path, { type, sentinels, ...(centre === undefined ? {} : { centre }) }];
    })),
  };
}

export function writeSettings(profile: DeviceProfile, state: CanonicalState, savedAt: Date): string {
  const { manufacturer, model } = profile.identity;
  const { inputs, outputs, routing } = profile.topology;
  const centres = centresOf(profile);
  const blocks = Object.fromEntries(describedBlocks(profile).map(({ path, type, fields }) => {
    const described = Object.entries(fields).map(([name, limits]) => {
      const parameter = (BLOCK_TYPES[type] as Readonly<Record<string, ParamId>>)[name];
      const definition = parameter === undefined ? undefined : PARAMETERS[parameter];
      return [name, { parameter, ...(definition !== undefined && "unit" in definition ? { unit: definition.unit } : {}), limits }];
    });
    const centre = centres.get(path);
    return [path, { type, ...(centre === undefined ? {} : { centreHz: centre }), fields: Object.fromEntries(described) }];
  }));
  return JSON.stringify(
    {
      format: FORMAT, version: VERSION, manufacturer, model, savedAt: savedAt.toISOString(), state,
      description: { inputs: inputs.length, outputs: outputs.length, sources: routing.sources, blocks },
    },
    (_key, value: unknown) => (value === Number.POSITIVE_INFINITY ? INFINITE : value),
    1,
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isValue = (value: unknown): value is Value =>
  typeof value === "number" || typeof value === "boolean" || typeof value === "string" || (Array.isArray(value) && value.every((entry) => typeof entry === "number"));
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 64;

/** The part of the description a transfer needs; anything unexpected in it is left out. */
function readDescription(value: unknown): SourceDescription | undefined {
  if (!isRecord(value) || !isCount(value["inputs"]) || !isCount(value["outputs"]) || !isRecord(value["blocks"])) return undefined;
  const sources = (Array.isArray(value["sources"]) ? value["sources"] : []).map((source: unknown): MatrixSource => {
    if (isRecord(source) && source["kind"] === "strip" && isCount(source["input"])) return { kind: "strip", input: source["input"] };
    return { kind: "sum", of: isRecord(source) && Array.isArray(source["of"]) ? source["of"].filter(isCount) : [] };
  });
  const blocks = Object.entries(value["blocks"]).flatMap(([path, block]): [string, SourceBlock][] => {
    if (!isRecord(block) || typeof block["type"] !== "string" || !Object.hasOwn(BLOCK_TYPES, block["type"])) return [];
    const { centreHz } = block;
    const sentinels = Object.entries(isRecord(block["fields"]) ? block["fields"] : {}).flatMap(([name, field]): [string, readonly Sentinel[]][] => {
      const limits = isRecord(field) ? field["limits"] : undefined;
      const listed = isRecord(limits) && Array.isArray(limits["sentinels"]) ? limits["sentinels"] : [];
      const known = listed.flatMap((entry: unknown): Sentinel[] => {
        if (!isRecord(entry) || typeof entry["value"] !== "number") return [];
        const { value: at, meaning } = entry;
        return meaning === "off" || meaning === "bypass" || meaning === "infinite" ? [{ value: at as number, meaning }] : [];
      });
      return known.length === 0 ? [] : [[name, known]];
    });
    return [[path, { type: block["type"] as BlockTypeId, sentinels: Object.fromEntries(sentinels), ...(typeof centreHz === "number" ? { centre: centreHz } : {}) }]];
  });
  return { inputs: value["inputs"], outputs: value["outputs"], sources, blocks: Object.fromEntries(blocks) };
}

/** Checks form and model; whether each value fits the device is the driver's to say. */
export function readSettings(text: string, { identity }: DeviceProfile, coverage: AnyDriver["coverage"]): ReadFile {
  const problem = (kind: FileProblem): ReadFile => ({ kind: "problem", problem: kind });
  let file: unknown;
  try {
    file = JSON.parse(text, (_key, value: unknown) => (value === INFINITE ? Number.POSITIVE_INFINITY : value));
  } catch {
    return problem("not-a-settings-file");
  }
  if (!isRecord(file)) return problem("not-a-settings-file");
  const former = file["format"] === FORMER.format;
  if ((!former && file["format"] !== FORMAT) || typeof file["version"] !== "number" || !isRecord(file["state"])) return problem("not-a-settings-file");
  if (file["version"] > (former ? FORMER.version : VERSION)) return problem("newer-version");
  const { manufacturer, model } = file;
  const same = manufacturer === identity.manufacturer && model === identity.model;
  const ignored: string[] = [];
  const known: [string, BlockValues][] = [];
  for (const [path, values] of Object.entries(file["state"])) {
    if (!isRecord(values) || (same && !Object.hasOwn(coverage, path))) {
      ignored.push(path);
      continue;
    }
    const kept = Object.entries(values).filter((entry): entry is [string, Value] => {
      const fits = isValue(entry[1]) && (!same || Object.hasOwn(coverage[path] ?? {}, entry[0]));
      if (!fits) ignored.push(`${path}.${entry[0]}`);
      return fits;
    });
    known.push([path, Object.fromEntries(kept)]);
  }
  const state = Object.fromEntries(known);
  if (same) return { kind: "same-model", state, ignored };
  const description = former ? undefined : readDescription(file["description"]);
  return { kind: "other-model", manufacturer: String(manufacturer), model: String(model), state, ...(description === undefined ? {} : { description }) };
}
