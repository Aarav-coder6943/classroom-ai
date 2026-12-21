import { describe, expect, it } from "vitest";
import { createLipSyncDriver, visemeOpenness } from "./viseme";

describe("viseme mapping", () => {
  it("opens the mouth for vowels and closes it for labials", () => {
    expect(visemeOpenness("a")).toBeGreaterThan(0.8);
    expect(visemeOpenness("O")).toBeGreaterThan(0.8);
    expect(visemeOpenness("m")).toBeLessThan(0.1);
    expect(visemeOpenness("b")).toBeLessThan(0.1);
    expect(visemeOpenness(" ")).toBe(0);
  });

  it("keeps consonants partially open", () => {
    const c = visemeOpenness("t");
    expect(c).toBeGreaterThan(0.1);
    expect(c).toBeLessThan(0.7);
  });
});

describe("lip sync driver", () => {
  it("opens toward vowel boundaries while speaking and relaxes to zero", () => {
    const driver = createLipSyncDriver();
    let now = 0;

    driver.start();
    driver.onBoundary(0, "apple");
    for (let i = 0; i < 60; i++) {
      now += 1 / 60;
      driver.tick(1 / 60, now);
    }
    expect(driver.speaking).toBe(true);
    expect(driver.openness).toBeGreaterThan(0.7);

    driver.stop();
    for (let i = 0; i < 60; i++) {
      now += 1 / 60;
      driver.tick(1 / 60, now);
    }
    expect(driver.openness).toBe(0);
  });

  it("falls back to a syllable cadence when no boundary events arrive", () => {
    const driver = createLipSyncDriver();
    let now = 0;
    driver.start();

    const samples: number[] = [];
    for (let i = 0; i < 120; i++) {
      now += 1 / 60;
      samples.push(driver.tick(1 / 60, now));
    }
    const varied = new Set(samples.map((s) => Math.round(s * 10)));
    expect(samples.some((s) => s > 0.3)).toBe(true); // mouth actually moves
    expect(varied.size).toBeGreaterThan(3); // and it varies like speech
  });

  it("clamps large frame gaps so tab-switches do not snap the mouth", () => {
    const driver = createLipSyncDriver();
    driver.start();
    driver.onBoundary(0, "aaaaaa");
    for (let i = 0; i < 30; i++) driver.tick(1 / 60, i / 60);
    const before = driver.openness;
    driver.tick(10, 10); // 10-second gap — must be clamped
    expect(Math.abs(driver.openness - before)).toBeLessThan(0.5);
  });
});
