import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTextInput } from "../../src/core/parse.js";
import { createRng } from "../../src/core/rng.js";
import { generateGeometry, validateGeometry } from "../../src/core/geometry.js";

const fixture = (name) =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");

test("generated geometry stays valid for every supported fixture", () => {
  for (const name of ["partner-observations.geojson", "comapeo-observations.geojson", "comapeo-tracks.geojson"]) {
    const dataset = parseTextInput(fixture(name), { filename: name });
    const rng = createRng(`geometry:${name}`);
    for (let index = 0; index < 12; index += 1) {
      const geometry = generateGeometry(dataset.geometry, rng);
      assert.deepEqual(validateGeometry(geometry, dataset.geometry), [], name);
    }
  }
});

test("polygon rings are closed and respect the source bounding box", () => {
  const dataset = parseTextInput(fixture("partner-observations.geojson"), {
    filename: "partner.geojson",
  });
  const rng = createRng("polygons");
  for (let index = 0; index < 8; index += 1) {
    const geometry = generateGeometry(
      { ...dataset.geometry, types: { Polygon: 1 }, nullRatio: 0 },
      rng,
    );
    assert.equal(geometry.type, "Polygon");
    for (const ring of geometry.coordinates) {
      assert.deepEqual(ring[0], ring[ring.length - 1]);
    }
    assert.deepEqual(validateGeometry(geometry, { ...dataset.geometry, types: { Polygon: 1 }, nullRatio: 0 }), []);
  }
});

test("validation rejects bad types, unclosed rings and out-of-bounds coordinates", () => {
  const profile = {
    types: { Point: 1, Polygon: 1 },
    nullRatio: 0,
    dimensions: 2,
    bbox: [0, 0, 1, 1],
  };
  assert.match(validateGeometry({ type: "LineString", coordinates: [[0, 0]] }, profile).join(" "), /not in the source/);
  assert.match(
    validateGeometry(
      { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0.5]]] },
      profile,
    ).join(" "),
    /not closed/,
  );
  assert.match(
    validateGeometry({ type: "Point", coordinates: [50, 50] }, profile).join(" "),
    /outside the source bounding box/,
  );
  assert.match(
    validateGeometry({ type: "Point", coordinates: [500, 0] }, profile).join(" "),
    /longitude .* out of range/,
  );
});
