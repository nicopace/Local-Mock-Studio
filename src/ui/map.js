// Lazy Leaflet preview. No external tiles are loaded by default, which keeps
// sensitive community data private. A basemap is opt-in from the UI.

const LEAFLET_VERSION = "1.9.4";
const LEAFLET_JS = `https://cdn.jsdelivr.net/npm/leaflet@${LEAFLET_VERSION}/dist/leaflet.js`;
const LEAFLET_CSS = `https://cdn.jsdelivr.net/npm/leaflet@${LEAFLET_VERSION}/dist/leaflet.css`;

let leafletPromise = null;

function loadScript(url) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${url}"]`);
    if (existing) {
      if (globalThis.L) resolve(globalThis.L);
      else existing.addEventListener("load", () => resolve(globalThis.L), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.onload = () => resolve(globalThis.L);
    script.onerror = () => reject(new Error("Could not load the map library."));
    document.head.append(script);
  });
}

export async function loadLeaflet() {
  if (globalThis.L) return globalThis.L;
  if (leafletPromise) return leafletPromise;

  if (!document.querySelector(`link[href="${LEAFLET_CSS}"]`)) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = LEAFLET_CSS;
    document.head.append(link);
  }

  leafletPromise = loadScript(LEAFLET_JS).then((L) => {
    if (!L) throw new Error("The map library did not initialize.");
    return L;
  });
  return leafletPromise;
}

function styleFor(type) {
  if (type === "Point" || type === "MultiPoint") return { color: "#4f46e5", fillColor: "#4f46e5" };
  if (type === "LineString" || type === "MultiLineString") return { color: "#ea580c", fillColor: "#ea580c" };
  return { color: "#0f766e", fillColor: "#0f766e" };
}

function featureStyle(feature) {
  const base = styleFor(feature.geometry?.type);
  return {
    ...base,
    weight: 2,
    opacity: 0.95,
    fillOpacity: 0.18,
    radius: 5,
  };
}

export async function renderMap(container, model, options = {}) {
  const L = await loadLeaflet();

  if (container._mockMap) {
    container._mockMap.remove();
    container._mockMap = null;
  }

  container.replaceChildren();
  container.classList.add("leaflet-map");
  const map = L.map(container, {
    zoomControl: options.zoomControl !== false,
    attributionControl: Boolean(options.basemap),
    preferCanvas: true,
  });
  container._mockMap = map;

  if (options.basemap) {
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "© OpenStreetMap contributors",
    }).addTo(map);
  }

  const layer = L.geoJSON(
    { type: "FeatureCollection", features: model.features ?? [] },
    {
      style: featureStyle,
      pointToLayer: (feature, latlng) =>
        L.circleMarker(latlng, {
          ...featureStyle(feature),
          radius: 5,
        }),
      onEachFeature: (feature, leafletLayer) => {
        const title =
          feature.properties?.site_name ??
          feature.properties?.name ??
          feature.properties?.$category ??
          feature.geometry?.type ??
          "Feature";
        leafletLayer.bindTooltip(String(title), { sticky: true });
      },
    },
  ).addTo(map);

  const bounds = options.bounds ?? model.bounds;
  if (bounds) {
    map.fitBounds(
      [
        [bounds[1], bounds[0]],
        [bounds[3], bounds[2]],
      ],
      { padding: [24, 24], maxZoom: 18 },
    );
  } else {
    map.setView([20, 0], 1);
  }

  L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);
  requestAnimationFrame(() => map.invalidateSize());

  return { map, layer };
}

export function destroyMap(container) {
  if (container?._mockMap) {
    container._mockMap.remove();
    container._mockMap = null;
  }
}
