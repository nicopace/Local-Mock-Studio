// Geometry inference, generation and structural validation for GeoJSON.

function eachPosition(geometry, callback) {
  if (!geometry) return;
  switch (geometry.type) {
    case "Point":
      if (Array.isArray(geometry.coordinates)) callback(geometry.coordinates);
      break;
    case "MultiPoint":
    case "LineString":
      for (const position of geometry.coordinates ?? []) callback(position);
      break;
    case "MultiLineString":
    case "Polygon":
      for (const line of geometry.coordinates ?? []) {
        for (const position of line) callback(position);
      }
      break;
    case "MultiPolygon":
      for (const polygon of geometry.coordinates ?? []) {
        for (const ring of polygon) {
          for (const position of ring) callback(position);
        }
      }
      break;
    case "GeometryCollection":
      for (const child of geometry.geometries ?? []) eachPosition(child, callback);
      break;
    default:
      break;
  }
}

export function inferGeometryProfile(features) {
  const types = {};
  let nullCount = 0;
  let dimensions = 0;
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  let minAltitude = Infinity;
  let maxAltitude = -Infinity;
  let hasAltitude = false;

  for (const feature of features) {
    const geometry = feature?.geometry ?? null;
    if (!geometry) {
      nullCount += 1;
      continue;
    }
    types[geometry.type] = (types[geometry.type] ?? 0) + 1;
    eachPosition(geometry, (position) => {
      const [lon, lat, altitude] = position;
      if (typeof lon !== "number" || typeof lat !== "number") return;
      minLon = Math.min(minLon, lon);
      maxLon = Math.max(maxLon, lon);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
      dimensions = Math.max(dimensions, position.length);
      if (typeof altitude === "number") {
        hasAltitude = true;
        minAltitude = Math.min(minAltitude, altitude);
        maxAltitude = Math.max(maxAltitude, altitude);
      }
    });
  }

  const total = features.length;
  if (total === 0) return null;

  const hasCoordinates = Number.isFinite(minLon);
  return {
    types,
    nullRatio: total ? nullCount / total : 0,
    dimensions: hasAltitude ? 3 : dimensions || 2,
    hasAltitude,
    bbox: hasCoordinates ? [minLon, minLat, maxLon, maxLat] : null,
    altitude: hasAltitude ? [minAltitude, maxAltitude] : null,
    total,
  };
}

function paddedBbox(profile) {
  if (!profile?.bbox) return [-10, -10, 10, 10];
  const [minLon, minLat, maxLon, maxLat] = profile.bbox;
  const padLon = Math.max((maxLon - minLon) * 0.04, 1e-6);
  const padLat = Math.max((maxLat - minLat) * 0.04, 1e-6);
  return [minLon - padLon, minLat - padLat, maxLon + padLon, maxLat + padLat];
}

function randomPosition(rng, profile, bbox = paddedBbox(profile)) {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const position = [rng.float(minLon, maxLon), rng.float(minLat, maxLat)];
  if (profile?.dimensions === 3) {
    const [minAltitude, maxAltitude] = profile.altitude ?? [0, 100];
    position.push(
      Number.isInteger(minAltitude) && Number.isInteger(maxAltitude)
        ? rng.int(minAltitude, maxAltitude)
        : rng.float(minAltitude, maxAltitude),
    );
  }
  return position;
}

function closeRing(ring) {
  if (ring.length === 0) return ring;
  return [...ring, [...ring[0]]];
}

function randomPolygon(rng, profile) {
  const bbox = paddedBbox(profile);
  const center = randomPosition(rng, profile, bbox);
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const maxRadiusLon = Math.max((maxLon - minLon) * 0.25, 0.0005);
  const maxRadiusLat = Math.max((maxLat - minLat) * 0.25, 0.0005);
  const count = rng.int(4, 7);
  const ring = [];

  for (let index = 0; index < count; index += 1) {
    const angle = (Math.PI * 2 * index) / count + rng.float(-0.15, 0.15);
    const radius = rng.float(0.55, 1);
    const lon = Math.min(
      maxLon,
      Math.max(minLon, center[0] + Math.cos(angle) * maxRadiusLon * radius),
    );
    const lat = Math.min(
      maxLat,
      Math.max(minLat, center[1] + Math.sin(angle) * maxRadiusLat * radius),
    );
    const position = [lon, lat];
    if (center.length === 3) {
      const [minAltitude, maxAltitude] = profile.altitude ?? [0, 100];
      position.push(rng.float(minAltitude, maxAltitude));
    }
    ring.push(position);
  }

  return closeRing(ring);
}

function weightedType(profile, rng) {
  const entries = Object.entries(profile?.types ?? {});
  if (entries.length === 0) return "Point";
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  let target = rng.next() * total;
  for (const [type, count] of entries) {
    target -= count;
    if (target <= 0) return type;
  }
  return entries[entries.length - 1][0];
}

export function generateGeometry(profile, rng) {
  if (!profile) return null;
  if (rng.chance(profile.nullRatio)) return null;

  const type = weightedType(profile, rng);
  switch (type) {
    case "Point":
      return { type, coordinates: randomPosition(rng, profile) };
    case "MultiPoint":
      return {
        type,
        coordinates: Array.from({ length: rng.int(2, 4) }, () => randomPosition(rng, profile)),
      };
    case "LineString":
      return {
        type,
        coordinates: Array.from({ length: rng.int(3, 6) }, () => randomPosition(rng, profile)),
      };
    case "MultiLineString":
      return {
        type,
        coordinates: Array.from({ length: rng.int(1, 2) }, () =>
          Array.from({ length: rng.int(3, 5) }, () => randomPosition(rng, profile)),
        ),
      };
    case "Polygon":
      return { type, coordinates: [randomPolygon(rng, profile)] };
    case "MultiPolygon":
      return {
        type,
        coordinates: Array.from({ length: rng.int(1, 2) }, () => [randomPolygon(rng, profile)]),
      };
    case "GeometryCollection":
      return {
        type,
        geometries: [
          { type: "Point", coordinates: randomPosition(rng, profile) },
          {
            type: "LineString",
            coordinates: Array.from({ length: rng.int(3, 5) }, () => randomPosition(rng, profile)),
          },
        ],
      };
    default:
      return { type: "Point", coordinates: randomPosition(rng, profile) };
  }
}

function positionInside(position, bbox, tolerance) {
  const [lon, lat] = position;
  const [minLon, minLat, maxLon, maxLat] = bbox;
  return (
    lon >= minLon - tolerance &&
    lon <= maxLon + tolerance &&
    lat >= minLat - tolerance &&
    lat <= maxLat + tolerance
  );
}

export function validateGeometry(geometry, profile) {
  const errors = [];
  if (!geometry) {
    if (profile && profile.nullRatio === 0) errors.push("geometry is null");
    return errors;
  }
  if (!profile) return errors;

  if (profile.types && !profile.types[geometry.type]) {
    errors.push(`geometry type ${geometry.type} was not in the source`);
  }

  const positions = [];
  eachPosition(geometry, (position) => positions.push(position));
  if (positions.length === 0) errors.push("geometry has no coordinates");

  const tolerance = profile.bbox
    ? Math.max((profile.bbox[2] - profile.bbox[0]) * 0.06, (profile.bbox[3] - profile.bbox[1]) * 0.06, 0.0001)
    : 0;

  for (const position of positions) {
    if (!Array.isArray(position) || position.length < 2) {
      errors.push("position must have at least longitude and latitude");
      continue;
    }
    const [lon, lat] = position;
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      errors.push("position contains a non-finite coordinate");
      continue;
    }
    if (lon < -180 || lon > 180) errors.push(`longitude ${lon} is out of range`);
    if (lat < -90 || lat > 90) errors.push(`latitude ${lat} is out of range`);
    if (profile.bbox && !positionInside(position, profile.bbox, tolerance)) {
      errors.push(`position ${lon},${lat} is outside the source bounding box`);
    }
  }

  if (geometry.type === "LineString" && (geometry.coordinates?.length ?? 0) < 2) {
    errors.push("LineString needs at least two positions");
  }
  if (geometry.type === "Polygon") {
    for (const ring of geometry.coordinates ?? []) {
      if (ring.length < 4) errors.push("Polygon ring needs at least four positions");
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (!first || !last || first[0] !== last[0] || first[1] !== last[1]) {
        errors.push("Polygon ring is not closed");
      }
    }
  }

  return [...new Set(errors)];
}

export function geometryTypeSummary(profile) {
  if (!profile) return "none";
  return Object.entries(profile.types)
    .map(([type, count]) => `${type} (${count})`)
    .join(", ") || "null only";
}
