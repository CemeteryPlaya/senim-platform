import { describe, expect, it } from "vitest";
import { pointOf } from "./point";

describe("точка адреса из базы", () => {
  it("обе координаты — точка; ни одной — null", () => {
    expect(pointOf({ addressLat: 51.128207, addressLng: 71.430411 })).toEqual({ lat: 51.128207, lng: 71.430411 });
    expect(pointOf({ addressLat: null, addressLng: null })).toBeNull();
  });

  it("центр города — не точка: его ставил геокодер, который знает только города", () => {
    expect(pointOf({ addressLat: 51.1282, addressLng: 71.4305 })).toBeNull();
    expect(pointOf({ addressLat: 43.2383, addressLng: 76.9454 })).toBeNull();
  });
});
