import express from "express";
import crypto from "crypto";

const router = express.Router();

const getRazorpayCreds = () => ({
  keyId: process.env.RAZORPAY_KEY_ID || "rzp_test_U9WiYEE4GGIAaR",
  keySecret: process.env.RAZORPAY_KEY_SECRET || "TaofRGwkcOROPhGzPrgSGKt4",
});

// POST /api/payments/razorpay/create-order
router.post("/payments/razorpay/create-order", async (req, res) => {
  try {
    const { amount, currency = "INR", receipt } = req.body || {};
    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      return res.status(400).json({ error: "Valid amount is required" });
    }

    const { keyId, keySecret } = getRazorpayCreds();
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");

    const rpRes = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${auth}`,
      },
      body: JSON.stringify({
        amount: Math.round(numAmount * 100),
        currency,
        receipt: receipt || `lbc_rcpt_${Date.now()}`,
      }),
    });

    const data = await rpRes.json();
    if (!rpRes.ok) {
      return res.status(rpRes.status).json({ error: data?.error?.description || "Razorpay order creation failed" });
    }

    res.json({
      order_id: data.id,
      amount: data.amount,
      currency: data.currency,
      key_id: keyId,
    });
  } catch (err) {
    console.error("Razorpay create-order error:", err);
    res.status(500).json({ error: "Failed to initialize Razorpay payment" });
  }
});

// POST /api/payments/razorpay/verify
router.post("/payments/razorpay/verify", async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ verified: false, error: "Missing payment verification fields" });
    }

    const { keySecret } = getRazorpayCreds();
    const expected = crypto
      .createHmac("sha256", keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    if (expected !== razorpay_signature) {
      return res.status(400).json({ verified: false, error: "Invalid payment signature" });
    }

    res.json({
      verified: true,
      razorpay_order_id,
      razorpay_payment_id,
    });
  } catch (err) {
    console.error("Razorpay verify error:", err);
    res.status(500).json({ verified: false, error: "Payment verification failed" });
  }
});

export default router;
