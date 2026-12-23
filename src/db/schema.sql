-- LBC Moto PostgreSQL Schema (Shared between lbc-admin and lbcmoto-frontend)

CREATE TABLE IF NOT EXISTS admin_users (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  username VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(50) DEFAULT 'Super Admin',
  permissions JSONB DEFAULT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS collections (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  slug VARCHAR(255) UNIQUE,
  category VARCHAR(120) DEFAULT 'Accessories',
  description TEXT DEFAULT '',
  image TEXT DEFAULT '',
  badge VARCHAR(80) DEFAULT '',
  is_bestseller BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE collections ADD COLUMN IF NOT EXISTS badge VARCHAR(80) DEFAULT '';
ALTER TABLE collections ADD COLUMN IF NOT EXISTS is_bestseller BOOLEAN DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  slug VARCHAR(255) UNIQUE NOT NULL,
  weight VARCHAR(80) DEFAULT '',
  category VARCHAR(120) DEFAULT 'Accessories',
  description TEXT DEFAULT '',
  long_description TEXT DEFAULT '',
  price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  old_price NUMERIC(12, 2),
  rating NUMERIC(3, 2) DEFAULT 5.0,
  is_sale BOOLEAN DEFAULT FALSE,
  is_new_model BOOLEAN DEFAULT FALSE,
  is_top_seller BOOLEAN DEFAULT FALSE,
  stock_quantity INTEGER DEFAULT 25,
  sku VARCHAR(120) DEFAULT '',
  video_url TEXT DEFAULT '',
  instagram_reel TEXT DEFAULT '',
  color VARCHAR(120) DEFAULT '',
  material VARCHAR(120) DEFAULT '',
  size VARCHAR(120) DEFAULT '',
  vendor VARCHAR(120) DEFAULT 'lbcmoto.com',
  model_number VARCHAR(120) DEFAULT '',
  feature TEXT DEFAULT '',
  features JSONB DEFAULT '[]'::jsonb,
  tech_chips JSONB DEFAULT '[]'::jsonb,
  bundles JSONB DEFAULT '[]'::jsonb,
  in_the_box JSONB DEFAULT '[]'::jsonb,
  show_warranty_disclaimer BOOLEAN DEFAULT TRUE,
  tab_visibility JSONB DEFAULT '{"features":true,"specs":true,"inTheBox":true,"reviews":true}'::jsonb,
  specifications TEXT DEFAULT '',
  image TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE products ADD COLUMN IF NOT EXISTS features JSONB DEFAULT '[]'::jsonb;
ALTER TABLE products ADD COLUMN IF NOT EXISTS tech_chips JSONB DEFAULT '[]'::jsonb;
ALTER TABLE products ADD COLUMN IF NOT EXISTS bundles JSONB DEFAULT '[]'::jsonb;
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_new_model BOOLEAN DEFAULT FALSE;
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_top_seller BOOLEAN DEFAULT FALSE;
ALTER TABLE products ADD COLUMN IF NOT EXISTS in_the_box JSONB DEFAULT '[]'::jsonb;
ALTER TABLE products ADD COLUMN IF NOT EXISTS show_warranty_disclaimer BOOLEAN DEFAULT TRUE;
ALTER TABLE products ADD COLUMN IF NOT EXISTS tab_visibility JSONB DEFAULT '{"features":true,"specs":true,"inTheBox":true,"reviews":true}'::jsonb;

CREATE TABLE IF NOT EXISTS product_collections (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, collection_id)
);

CREATE TABLE IF NOT EXISTS product_images (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  image TEXT NOT NULL,
  color VARCHAR(120),
  sort_order INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE product_images ADD COLUMN IF NOT EXISTS color VARCHAR(120);

CREATE TABLE IF NOT EXISTS product_variants (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  color VARCHAR(120) NOT NULL,
  color_code VARCHAR(50),
  price NUMERIC(12, 2),
  stock_quantity INTEGER DEFAULT 10,
  sku VARCHAR(120),
  image TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reviews (
  id SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  author VARCHAR(150) NOT NULL,
  bike VARCHAR(150) DEFAULT '',
  rating INTEGER DEFAULT 5,
  title VARCHAR(255) DEFAULT '',
  comment TEXT DEFAULT '',
  images JSONB DEFAULT '[]'::jsonb,
  video TEXT DEFAULT '',
  status VARCHAR(20) DEFAULT 'pending',
  verified BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  first_name VARCHAR(120) DEFAULT '',
  last_name VARCHAR(120) DEFAULT '',
  email VARCHAR(255) UNIQUE NOT NULL,
  phone VARCHAR(50) DEFAULT '',
  address TEXT DEFAULT '',
  city VARCHAR(120) DEFAULT '',
  state VARCHAR(120) DEFAULT '',
  pincode VARCHAR(30) DEFAULT '',
  country VARCHAR(100) DEFAULT 'India',
  notes TEXT DEFAULT '',
  password_hash TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  order_number VARCHAR(80) UNIQUE,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  full_name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(50) DEFAULT '',
  address TEXT DEFAULT '',
  city VARCHAR(120) DEFAULT '',
  state VARCHAR(120) DEFAULT '',
  pincode VARCHAR(30) DEFAULT '',
  country VARCHAR(100) DEFAULT 'India',
  payment_method VARCHAR(80) DEFAULT 'Prepaid',
  is_paid BOOLEAN DEFAULT FALSE,
  status VARCHAR(80) DEFAULT 'Pending',
  subtotal NUMERIC(12, 2) DEFAULT 0,
  discount_amount NUMERIC(12, 2) DEFAULT 0,
  coupon_code VARCHAR(80) DEFAULT '',
  shipping_fee NUMERIC(12, 2) DEFAULT 0,
  total_price NUMERIC(12, 2) DEFAULT 0,
  tracking_number VARCHAR(150) DEFAULT '',
  courier_name VARCHAR(120) DEFAULT '',
  tracking_url TEXT DEFAULT '',
  razorpay_order_id VARCHAR(120) DEFAULT '',
  razorpay_payment_id VARCHAR(120) DEFAULT '',
  refund_status VARCHAR(40) DEFAULT '',
  refund_amount NUMERIC(12, 2) DEFAULT 0,
  refunded_at TIMESTAMPTZ,
  notes TEXT DEFAULT '',
  is_deleted BOOLEAN DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  deleted_by VARCHAR(120),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  title VARCHAR(255) NOT NULL,
  image TEXT DEFAULT '',
  price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  quantity INTEGER NOT NULL DEFAULT 1,
  color VARCHAR(120) DEFAULT '',
  size VARCHAR(120) DEFAULT '',
  material VARCHAR(120) DEFAULT ''
);

CREATE TABLE IF NOT EXISTS coupons (
  id SERIAL PRIMARY KEY,
  code VARCHAR(100) UNIQUE NOT NULL,
  discount_percentage NUMERIC(5, 2) NOT NULL DEFAULT 0,
  valid_from TIMESTAMPTZ,
  valid_to TIMESTAMPTZ,
  minimum_purchase_amount NUMERIC(12, 2) DEFAULT 0,
  applies_to VARCHAR(50) DEFAULT 'all',
  products JSONB DEFAULT '[]'::jsonb,
  categories JSONB DEFAULT '[]'::jsonb,
  collections JSONB DEFAULT '[]'::jsonb,
  variants JSONB DEFAULT '[]'::jsonb,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE coupons ADD COLUMN IF NOT EXISTS discount_type VARCHAR(40) NOT NULL DEFAULT 'percentage';
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) DEFAULT 0;
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS buy_qty INTEGER DEFAULT 1;
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS get_qty INTEGER DEFAULT 1;
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS get_discount_percent NUMERIC(5, 2) DEFAULT 100;
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS tiers_json JSONB DEFAULT '[]'::jsonb;
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS blog_categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) UNIQUE NOT NULL,
  slug VARCHAR(180) UNIQUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS blog_posts (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  slug VARCHAR(255) UNIQUE,
  content TEXT DEFAULT '',
  image TEXT DEFAULT '',
  category_id INTEGER REFERENCES blog_categories(id) ON DELETE SET NULL,
  is_published BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS faqs (
  id SERIAL PRIMARY KEY,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  sort_order INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contact_inquiries (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(50) DEFAULT '',
  bike_model VARCHAR(150) DEFAULT '',
  subject VARCHAR(255) DEFAULT '',
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS store_settings (
  id SERIAL PRIMARY KEY,
  store_name VARCHAR(150) DEFAULT 'LBC MOTO',
  support_email VARCHAR(255) DEFAULT 'support@lbcmoto.com',
  support_phone VARCHAR(50) DEFAULT '+91-9113267548',
  currency_symbol VARCHAR(10) DEFAULT '₹',
  shipping_fee NUMERIC(10, 2) DEFAULT 0,
  free_shipping_threshold NUMERIC(10, 2) DEFAULT 0,
  tax_rate NUMERIC(5, 2) DEFAULT 18,
  razorpay_mode VARCHAR(20) DEFAULT 'test',
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS homepage_banners (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  subtitle TEXT DEFAULT '',
  badge VARCHAR(100) DEFAULT '',
  image TEXT DEFAULT '',
  cta_text VARCHAR(80) DEFAULT 'SHOP NOW',
  cta_link VARCHAR(255) DEFAULT '#products',
  sort_order INTEGER DEFAULT 0,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS warranty_registrations (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) NOT NULL,
  product_purchased VARCHAR(255) NOT NULL,
  other_product_name VARCHAR(255) DEFAULT 'NA',
  store_name VARCHAR(255) NOT NULL,
  store_location VARCHAR(255) NOT NULL,
  purchase_date DATE NOT NULL,
  accepted_disclaimer BOOLEAN NOT NULL DEFAULT TRUE,
  invoice_url TEXT DEFAULT '',
  invoice_filename VARCHAR(255) DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id SERIAL PRIMARY KEY,
  customer_id INTEGER REFERENCES customers(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL,
  code_hash VARCHAR(128) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS brands (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  logo_url TEXT DEFAULT '',
  sort_order INTEGER DEFAULT 0,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
