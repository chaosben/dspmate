/** Shape of a device profile: declarative, without addresses, opcodes or raw values. */

import type { BlockTypeId, BlockValues, Constraint, FieldOf, Value } from "../catalogue/index.ts";
import type { AnyDriver, OperationKind } from "../protocol/driver.ts";
import type { ToolRuleId } from "./tool-rules.ts";

export type Evidence = "verified" | "probable" | "manual" | "guess" | "unknown";
/** `source`: a manual page, a capture or a section of the device's protocol documents. */
export interface Sourced { readonly level: Evidence; readonly source: string }
/** A competing reading of a statement. `value: "absent"`: the source says the block is not there. */
export interface Reading { readonly value: unknown; readonly source: string }
/** Argument type of a family factory: a disputed fact cannot be passed without its competitors. */
export interface Contested<T> extends Sourced { readonly value: T; readonly contested: readonly Reading[] }

export type Fields<T extends BlockTypeId> = { readonly [F in FieldOf<T>]?: Constraint };

export interface Basic<T extends BlockTypeId> { readonly values: { readonly [F in FieldOf<T>]?: Value }; readonly evidence: Sourced }

/** Equal blocks below their parent: EQ bands, notches. Path `<parent>.<n>`. */
export interface ItemsOf<T extends BlockTypeId> {
  readonly type: T;
  readonly count: number;
  readonly fields: Fields<T>;
  /** Fixed centre frequencies in Hz of a graphic equalizer's bands. */
  readonly centres?: readonly number[];
  /** What a reset sets each of them to: the unit's own basic state. */
  readonly basic?: { readonly values: readonly BlockValues[]; readonly evidence: Sourced };
  readonly evidence: Sourced;
}

type EachType<Of extends { [T in BlockTypeId]: unknown }> = Of[BlockTypeId];
export type Items = EachType<{ [T in BlockTypeId]: ItemsOf<T> }>;

export interface BlockOf<T extends BlockTypeId> {
  readonly kind: "block";
  /** Path within its strip: `in.<n>.<id>`, or `system.<id>`. */
  readonly id: string;
  readonly type: T;
  /** The manufacturer's name where it differs from the canonical one. */
  readonly label?: string;
  /** Exactly the fields this device has. */
  readonly fields: Fields<T>;
  readonly items?: Items;
  /** The field that takes the block out of the signal path, and the value that does. */
  readonly bypass?: { readonly field: FieldOf<T>; readonly value: true | "bypass" };
  /** What a reset sets the block to: its values in the unit's own basic state, without its switch. */
  readonly basic?: Basic<T>;
  readonly toolRules?: readonly ToolRuleId[];
  readonly evidence: Sourced;
  readonly overrides?: { readonly [F in FieldOf<T>]?: Sourced };
}

export type BlockInstance = EachType<{ [T in BlockTypeId]: BlockOf<T> }>;

/** Members share one slot; `selector` is a field of the group's own block. Inactive members keep their values. */
export interface AlternativeOf<T extends BlockTypeId> {
  readonly kind: "alternative";
  readonly block: BlockOf<T>;
  readonly selector: FieldOf<T>;
  /** Together they cover every value of the selector exactly once; a member may have no block of its own. */
  readonly members: readonly { readonly covers: readonly string[]; readonly blocks: readonly BlockInstance[] }[];
}
export type AlternativeGroup = EachType<{ [T in BlockTypeId]: AlternativeOf<T> }>;
export type Slot = BlockInstance | AlternativeGroup;

export interface Strip {
  /** Name when the device holds none. */
  readonly name: string;
  readonly chain: readonly Slot[];
  /** The list order is the display order; `claim` says whether a source also gives it as the signal order. */
  readonly order: { readonly claim: "documented" | "undocumented"; readonly evidence: Sourced };
}

export type MatrixSource = { readonly kind: "strip"; readonly input: number } | { readonly kind: "sum"; readonly of: readonly number[] };
/** One block of type `matrixRow` per output, path `matrix.<output>`. */
export interface Matrix {
  readonly sources: readonly MatrixSource[];
  readonly fields: Fields<"matrixRow">;
  readonly evidence: Sourced;
}

export interface LinkGroup {
  readonly side: "input" | "output";
  /** `modeSelected`: a field's value couples all strips. `userSelected`: the user picks them (operation `link`). */
  readonly membership: { readonly kind: "modeSelected"; readonly path: string; readonly field: string; readonly value: string } | { readonly kind: "userSelected" };
  /** Block ids that stay independent. */
  readonly independent: readonly string[];
  readonly evidence: Sourced;
}

/** `pickerName`: what the unit calls itself in the browser's list. A serial adapter has none: the operating system names it. */
export type Transport =
  | { readonly kind: "serial"; readonly baudRate: number; readonly dataBits: 7 | 8; readonly stopBits: 1 | 2; readonly parity: "none" | "even" | "odd";
      readonly usb?: { readonly vendorId: number; readonly productId: number } }
  | { readonly kind: "hid"; readonly vendorId: number; readonly productId: number; readonly pickerName: string;
      /** Without one the browser forgets the user's permission when the plug is pulled; only a new selection helps. */
      readonly hasSerialNumber: boolean };

export interface PresetModel {
  readonly slots: readonly { readonly label: string; readonly kind: "user" | "factory" }[];
  readonly name: { readonly maxLength: number; readonly charset: "ascii" | "unknown" };
  readonly operations: { readonly [K in "recall" | "store"]?: Sourced };
  /** Blocks a preset does not hold: a recall leaves them alone. */
  readonly outside: readonly string[];
}

export interface MeterModel {
  /** Ends of the display scale in the driver's dB. */
  readonly scale: { readonly min: number; readonly max: number };
  /** What 0 dB stands for; `none`: only differences mean something. */
  readonly reference: "none" | "digital-full-scale";
  readonly intervalMs: number;
  /** What the unit's report per output stands for: its limiter, or either of compressor and limiter. */
  readonly limiting: "none" | "limiter" | "compressor-or-limiter";
  /** The unit reports clipping per channel. */
  readonly clipping: boolean;
  /** Inputs, then outputs. */
  readonly channels: readonly Sourced[];
}

/** Something the device has beyond its blocks, and what the app makes of it. */
export interface Capability {
  readonly present: boolean;
  readonly app: "supported" | "not-reverse-engineered" | "not-reachable" | "deliberately-unimplemented";
  readonly evidence: Sourced;
}

export interface DeviceProfile {
  readonly identity: {
    readonly manufacturer: string;
    readonly model: string;
    /** What a unit of this model calls itself, and the exact reports the app was tested with. */
    readonly selfReport?: { readonly prefix: string; readonly tested: readonly string[] };
    /** Firmware versions the app was tested with, as the unit displays them. */
    readonly testedVersions: readonly string[];
  };
  readonly topology: { readonly inputs: readonly Strip[]; readonly routing: Matrix; readonly outputs: readonly Strip[]; readonly system: readonly Slot[] };
  readonly links: readonly LinkGroup[];
  /** Absent: documentation only. */
  readonly driver?: () => Promise<AnyDriver>;
  readonly transports: readonly Transport[];
  readonly timing: {
    readonly answerTimeoutMs: number;
    /** What the unit needs between a goodbye and the next connection; a hello that comes sooner may go unanswered. */
    readonly restAfterGoodbyeMs?: number;
  };
  /** What the user may have to do at the unit after a link that ended without a goodbye. */
  readonly afterLostLink?: { readonly kind: "panel-locked"; readonly evidence: Sourced };
  /** The unit can be locked with a password. */
  readonly unlock?: {
    readonly length: number;
    readonly charset: "digits" | "ascii";
    readonly factoryPassword: string;
    /** Who refuses a wrong one: the unit, or only programs that ask for it. */
    readonly checkedBy: "unit" | "software";
    readonly evidence: Sourced;
  };
  readonly presets: PresetModel;
  /** Operations beyond the presets. */
  readonly operations: { readonly [K in Exclude<OperationKind, "recall" | "store">]?: Sourced };
  readonly meters: MeterModel;
  readonly capabilities: Readonly<Record<string, Capability>>;
  /** Profile path → competing readings; `*` stands for every index. */
  readonly contested: Readonly<Record<string, readonly Reading[]>>;
}

/** These keep a block's type while its fields are checked against it. */
export const block = <const T extends BlockTypeId>(instance: Omit<BlockOf<T>, "kind">): BlockOf<T> => ({ kind: "block", ...instance });
export const items = <const T extends BlockTypeId>(entries: ItemsOf<T>): ItemsOf<T> => entries;
export const alternative = <const T extends BlockTypeId>(group: Omit<AlternativeOf<T>, "kind">): AlternativeOf<T> => ({ kind: "alternative", ...group });

export const sourced = (level: Evidence, source: string): Sourced => ({ level, source });
