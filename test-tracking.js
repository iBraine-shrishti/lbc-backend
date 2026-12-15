import assert from "node:assert/strict";
import { fetchShipmentTracking, normalizeTrackingStatus } from "./src/services/tracking.js";

async function runTests() {
  // Test 1: WareIQ primary success (GET {{base_url}}/tracking/v1/shipments/<awb>/all)
  const mockWareiqSuccess = async (url, opts) => {
    assert.ok(url.endsWith("/tracking/v1/shipments/AWB123456/all"), `Unexpected WareIQ URL: ${url}`);
    assert.equal(opts.method, "GET");
    return {
      ok: true,
      json: async () => ({
        data: {
          awb: "AWB123456",
          courier_name: "Delhivery",
          current_status: "In Transit",
          tracking_url: "https://track.wareiq.com/AWB123456",
          scans: [
            { timestamp: "2026-12-15T09:00:00Z", location: "Bengaluru Hub", status: "Picked Up", description: "Shipment picked up" },
            { timestamp: "2026-12-15T11:00:00Z", location: "Mumbai Hub", status: "In Transit", description: "Arrived at Mumbai Hub" },
          ],
        },
      }),
    };
  };

  const res1 = await fetchShipmentTracking("AWB123456", {
    wareiq: { fetchImpl: mockWareiqSuccess, baseUrl: "https://track.wareiq.com", apiKey: "test_wareiq_key" },
    shipdaak: { fetchImpl: async () => { throw new Error("Should not call Shipdaak"); }, apiKey: "test_shipdaak_key" },
  });
  assert.equal(res1.shipping_provider, "wareiq");
  assert.equal(res1.awb_number, "AWB123456");
  assert.equal(res1.normalized_status, "IN_TRANSIT");
  assert.equal(res1.events.length, 2);
  console.log("PASS Test 1: WareIQ primary tracking");

  // Test 2: WareIQ fails (500) -> Automatic fallback to Shipdaak
  const mockWareiqFail = async () => ({ ok: false, status: 500 });
  const mockShipdaakSuccess = async (url) => {
    assert.ok(url.endsWith("/v1/tracking/AWB999999"), `Unexpected Shipdaak URL: ${url}`);
    return {
      ok: true,
      json: async () => ({
        data: {
          awb: "AWB999999",
          courier_name: "Blue Dart",
          current_status: "Out for Delivery",
          events: [{ timestamp: "2026-12-15T10:30:00Z", location: "Pune", status: "Out for Delivery", description: "Out for delivery" }],
        },
      }),
    };
  };

  const res2 = await fetchShipmentTracking("AWB999999", {
    wareiq: { fetchImpl: mockWareiqFail, baseUrl: "https://track.wareiq.com", apiKey: "test_wareiq_key" },
    shipdaak: { fetchImpl: mockShipdaakSuccess, baseUrl: "https://api.shipdaak.com", apiKey: "test_shipdaak_key" },
  });
  assert.equal(res2.shipping_provider, "shipdaak");
  assert.equal(res2.normalized_status, "OUT_FOR_DELIVERY");
  assert.equal(res2.fallback_reason, "WareIQ API error (500)");
  console.log("PASS Test 2: WareIQ -> Shipdaak automatic fallback");

  // Test 3: Status normalization across all 7 internal statuses
  assert.equal(normalizeTrackingStatus("Order Placed"), "ORDER_PLACED");
  assert.equal(normalizeTrackingStatus("Picked Up"), "PICKED_UP");
  assert.equal(normalizeTrackingStatus("In Transit"), "IN_TRANSIT");
  assert.equal(normalizeTrackingStatus("Out for Delivery"), "OUT_FOR_DELIVERY");
  assert.equal(normalizeTrackingStatus("Delivered"), "DELIVERED");
  assert.equal(normalizeTrackingStatus("NDR Exception"), "NDR_EXCEPTION");
  assert.equal(normalizeTrackingStatus("RTO Initiated"), "RTO");
  console.log("PASS Test 3: All 7 normalized statuses");
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
