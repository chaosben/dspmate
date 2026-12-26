import { describe, expect, it } from "vitest";
import { Notches, WheelTurns } from "./wheel.ts";

describe("a turn of the wheel", () => {
  it("belongs to the control the pointer was resting on", () => {
    const turns = new WheelTurns<string>();
    turns.moved("gain", 10, 10, 0);
    expect(turns.turned(500).owner).toBe("gain");
  });
  it("scrolls the page when it began elsewhere, whatever passes under the pointer", () => {
    const turns = new WheelTurns<string>();
    turns.moved(undefined, 10, 10, 0);
    expect(turns.turned(500).owner).toBeUndefined();
    turns.moved("gain", 10, 10, 510); // the page moved, not the pointer
    expect(turns.turned(520).owner).toBeUndefined();
    expect(turns.turned(5000).owner).toBeUndefined();
    turns.moved("gain", 11, 10, 6000);
    expect(turns.turned(6500).owner).toBe("gain");
  });
  it("does not change its owner while it lasts", () => {
    const turns = new WheelTurns<string>();
    turns.moved("gain", 10, 10, 0);
    turns.turned(500);
    turns.moved("delay", 60, 10, 600);
    expect(turns.turned(700).owner).toBe("gain");
    expect(turns.turned(1400).owner).toBe("delay");
  });
  it("needs the pointer to have come to rest", () => {
    const turns = new WheelTurns<string>();
    turns.moved("gain", 10, 10, 0);
    expect(turns.turned(100).owner).toBeUndefined();
  });
  it("is one undo step until it pauses", () => {
    const turns = new WheelTurns<string>();
    turns.moved("gain", 10, 10, 0);
    const { gesture } = turns.turned(500);
    expect(turns.turned(900).gesture).toBe(gesture);
    expect(turns.turned(1400).gesture).toBe(gesture);
    expect(turns.turned(2100).gesture).not.toBe(gesture);
  });
});

describe("notches", () => {
  it("counts a wheel's events and adds up a touchpad's", () => {
    const notches = new Notches();
    expect([100, -120, 53, 300].map((delta) => notches.count(delta, false))).toEqual([-1, 1, -1, -3]);
    expect(notches.count(3, true)).toBe(-1);
    expect([20, 20, 20, -20, -20, -20].map((delta) => notches.count(delta, false))).toEqual([0, 0, -1, 0, 0, 1]);
  });
});
