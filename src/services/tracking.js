const STATUS_MAP = [
  { match: /delivered/i, status: "DELIVERED" },
  { match: /out\s*for\s*delivery|ofd/i, status: "OUT_FOR_DELIVERY" },
  { match: /rto|return\s*to\s*origin/i, status: "RTO" },
  { match: /ndr|undelivered|exception|failed\s*attempt/i, status: "NDR_EXCEPTION" },
  { match: /in\s*transit|dispatched|reached|hub|shipped/i, status: "IN_TRANSIT" },
  { match: /picked\s*up|pickup|manifest/i, status: "PICKED_UP" },
  { match: /placed|pending|confirmed|created/i, status: "ORDER_PLACED" },
];

export function normalizeTrackingStatus(rawStatus = "") {
  const text = String(rawStatus || "").trim();
  for (const rule of STATUS_MAP) {
    if (rule.match.test(text)) return rule.status;
  }
  return "ORDER_PLACED";
}

/**
 * Fetch tracking from WareIQ:
 * GET {{base_url}}/tracking/v1/shipments/<awb>/all
 */
export async function fetchWareiqTracking(awb, { fetchImpl = fetch, baseUrl = process.env.WAREIQ_BASE_URL || "https://track.wareiq.com", apiKey = process.env.WAREIQ_API_KEY } = {}) {
  if (!awb) throw new Error("AWB is required");
  if (!apiKey) throw new Error("WAREIQ_API_KEY not configured");

  const url = `${baseUrl.replace(/\/$/, "")}/tracking/v1/shipments/${encodeURIComponent(awb)}/all`;
  const res = await fetchImpl(url, {
    method: "GET",
    headers: {
      "x-api-key": apiKey,
      "Authorization": `Bearer ${apiKey}`,
      "Accept": "application/json",
    },
  });

  if (!res.ok) {
    throw new Error(`WareIQ API error (${res.status})`);
  }

  const data = await res.json();
  const shipment = data?.data || data?.shipment || data || {};
  const rawStatus = shipment.current_status || shipment.status || "IN_TRANSIT";
  const rawEvents = Array.isArray(shipment.scans || shipment.events || shipment.tracking_history)
    ? (shipment.scans || shipment.events || shipment.tracking_history)
    : [];

  return {
    shipping_provider: "wareiq",
    awb_number: shipment.awb || awb,
    courier_name: shipment.courier_name || shipment.courier || "WareIQ Partner",
    raw_status: rawStatus,
    normalized_status: normalizeTrackingStatus(rawStatus),
    tracking_url: shipment.tracking_url || "",
    events: rawEvents.map((ev) => ({
      timestamp: ev.timestamp || ev.date || ev.updated_at || "",
      location: ev.location || ev.city || "",
      status: normalizeTrackingStatus(ev.status || ev.activity || ""),
      description: ev.description || ev.activity || ev.status || "",
    })),
  };
}

/**
 * Fetch tracking from Shipdaak (Backup):
 */
export async function fetchShipdaakTracking(awb, { fetchImpl = fetch, baseUrl = process.env.SHIPDAAK_BASE_URL || "https://api.shipdaak.com", apiKey = process.env.SHIPDAAK_API_KEY } = {}) {
  if (!awb) throw new Error("AWB is required");
  if (!apiKey) throw new Error("SHIPDAAK_API_KEY not configured");

  const url = `${baseUrl.replace(/\/$/, "")}/v1/tracking/${encodeURIComponent(awb)}`;
  const res = await fetchImpl(url, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Accept": "application/json",
    },
  });

  if (!res.ok) {
    throw new Error(`Shipdaak API error (${res.status})`);
  }

  const data = await res.json();
  const shipment = data?.data || data || {};
  const rawStatus = shipment.current_status || shipment.status || "IN_TRANSIT";
  const rawEvents = Array.isArray(shipment.events || shipment.scans) ? (shipment.events || shipment.scans) : [];

  return {
    shipping_provider: "shipdaak",
    awb_number: shipment.awb || awb,
    courier_name: shipment.courier_name || "Shipdaak Partner",
    raw_status: rawStatus,
    normalized_status: normalizeTrackingStatus(rawStatus),
    tracking_url: shipment.tracking_url || "",
    events: rawEvents.map((ev) => ({
      timestamp: ev.timestamp || ev.date || "",
      location: ev.location || "",
      status: normalizeTrackingStatus(ev.status || ""),
      description: ev.description || ev.status || "",
    })),
  };
}

/**
 * Dual-provider tracking with automatic WareIQ -> Shipdaak fallback.
 */
export async function fetchShipmentTracking(awb, options = {}) {
  try {
    return await fetchWareiqTracking(awb, options.wareiq || options);
  } catch (wareiqErr) {
    const fallback = await fetchShipdaakTracking(awb, options.shipdaak || options);
    return {
      ...fallback,
      fallback_reason: wareiqErr.message,
    };
  }
}
