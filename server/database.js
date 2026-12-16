import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const dataDirectory = process.env.POS_DATA_DIR || path.resolve(currentDir, "../data");
fs.mkdirSync(dataDirectory, { recursive: true });

const databasePath = path.join(dataDirectory, "retail-pos.sqlite");
export const db = new Database(databasePath);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

db.exec(`

  CREATE TABLE IF NOT EXISTS pos_datasets (
    dataset_key TEXT PRIMARY KEY,
    dataset_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    barcode TEXT NOT NULL UNIQUE,
    price REAL NOT NULL CHECK (price > 0),
    purchase_price REAL NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
    stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
    category TEXT NOT NULL,
    is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sales (
    receipt_number TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    subtotal REAL NOT NULL CHECK (subtotal >= 0),
    discount REAL NOT NULL CHECK (discount >= 0),
    tax REAL NOT NULL CHECK (tax >= 0),
    total REAL NOT NULL CHECK (total >= 0),
    payment_method TEXT NOT NULL,
    amount_received REAL NOT NULL CHECK (amount_received >= 0),
    change_amount REAL NOT NULL CHECK (change_amount >= 0),
    customer_id INTEGER,
    customer_name TEXT NOT NULL DEFAULT '',
    customer_phone TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS sale_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    receipt_number TEXT NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    barcode TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    price REAL NOT NULL CHECK (price >= 0),
    purchase_price REAL NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
    stock_at_sale INTEGER NOT NULL DEFAULT 0,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    FOREIGN KEY (receipt_number) REFERENCES sales(receipt_number) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS inventory_movements (
    id INTEGER PRIMARY KEY,
    product_id INTEGER,
    product_name TEXT NOT NULL,
    action TEXT NOT NULL,
    quantity_change INTEGER NOT NULL,
    previous_stock INTEGER NOT NULL,
    new_stock INTEGER NOT NULL CHECK (new_stock >= 0),
    reason TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS returns (
    return_number TEXT PRIMARY KEY,
    original_receipt TEXT NOT NULL,
    date TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    refund_total REAL NOT NULL CHECK (refund_total >= 0),
    refund_method TEXT NOT NULL,
    reason TEXT NOT NULL,
    FOREIGN KEY (original_receipt) REFERENCES sales(receipt_number) ON DELETE RESTRICT
  );

  CREATE TABLE IF NOT EXISTS return_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    return_number TEXT NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_refund REAL NOT NULL CHECK (unit_refund >= 0),
    amount REAL NOT NULL CHECK (amount >= 0),
    FOREIGN KEY (return_number) REFERENCES returns(return_number) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    category TEXT NOT NULL,
    description TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    payment_method TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
  CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
  CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at);
  CREATE INDEX IF NOT EXISTS idx_sale_items_receipt ON sale_items(receipt_number);
  CREATE INDEX IF NOT EXISTS idx_inventory_movements_product ON inventory_movements(product_id);
  CREATE INDEX IF NOT EXISTS idx_returns_original_receipt ON returns(original_receipt);
  CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date);
`);

db.prepare("INSERT OR IGNORE INTO schema_migrations (version) VALUES (1)").run();

const saveDefaultSetting = db.prepare(`
  INSERT OR IGNORE INTO app_settings (setting_key, setting_value, updated_at)
  VALUES (?, ?, ?)
`);
const settingsNow = Date.now();
saveDefaultSetting.run("currency_code", "KWD", settingsNow);
saveDefaultSetting.run("currency_locale", "en-KW", settingsNow);
saveDefaultSetting.run("currency_decimal_places", "3", settingsNow);

export function readAppSettings() {
  return Object.fromEntries(db.prepare("SELECT setting_key, setting_value FROM app_settings").all().map((row) => {
    // Older defaults were stored as plain text (KWD/en-KW/3), while newer
    // settings are JSON-encoded. Accept both formats so legacy databases load.
    try {
      return [row.setting_key, JSON.parse(row.setting_value)];
    } catch {
      return [row.setting_key, row.setting_value];
    }
  }));
}
export function writeAppSettings(settings) { if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new TypeError("Settings object is required."); const allowed=["shopName","address","phone","email","taxNumber","currencyCode","currencyLocale","receiptWidth","receiptTemplate","labelWidth","labelHeight","labelGap","labelTemplate","receiptPrinter","labelPrinter","receiptCopies","receiptFooter"]; const save=db.prepare("INSERT INTO app_settings (setting_key,setting_value,updated_at) VALUES (?,?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at"); const tx=db.transaction(()=>{for(const key of allowed) if(settings[key]!==undefined) save.run(key,JSON.stringify(settings[key]),Date.now());}); tx(); return readAppSettings(); }

export const databaseInfo = {
  path: databasePath,
  journalMode: db.pragma("journal_mode", { simple: true }),
  schemaVersion: db.prepare("SELECT MAX(version) AS version FROM schema_migrations").get().version
};


const allowedDatasets = ["products", "customers", "sales", "returns", "expenses", "stockMovements"];

function convertMoneyFields(datasetKey, records, direction) {
  const moneyFields = {
    products: ["price", "purchasePrice"],
    sales: ["subtotal", "discount", "tax", "total", "amountReceived", "change"],
    expenses: ["amount"],
    returns: ["refundTotal"]
  };
  const convert = (value) => direction === "toFils"
    ? (Number.isFinite(Number(value)) ? Math.round(Number(value) * 1000) : 0)
    : Number(value) / 1000;
  return records.map((record) => {
    const copy = { ...record };
    for (const field of moneyFields[datasetKey] ?? []) {
      if (copy[field] !== undefined) copy[field] = convert(copy[field]);
    }
    if (datasetKey === "sales" && Array.isArray(copy.items)) {
      copy.items = copy.items.map((item) => ({
        ...item,
        price: convert(item.price),
        purchasePrice: convert(item.purchasePrice ?? 0)
      }));
    }
    if (datasetKey === "returns" && Array.isArray(copy.items)) {
      copy.items = copy.items.map((item) => ({
        ...item,
        unitRefund: convert(item.unitRefund),
        amount: convert(item.amount)
      }));
    }
    return copy;
  });
}

export function readPosData() {
  const rows = db.prepare("SELECT dataset_key, dataset_json FROM pos_datasets").all();
  const stored = Object.fromEntries(rows.map((row) => [row.dataset_key, JSON.parse(row.dataset_json)]));
  return Object.fromEntries(allowedDatasets.map((key) => [key, Array.isArray(stored[key]) ? convertMoneyFields(key, stored[key], "fromFils") : []]));
}

export function writePosData(datasets) {
  if (!datasets || typeof datasets !== "object" || Array.isArray(datasets)) {
    throw new TypeError("A datasets object is required.");
  }
  for (const key of allowedDatasets) {
    if (!Array.isArray(datasets[key])) throw new TypeError("Dataset must be an array: " + key);
    if (datasets[key].length > 100000) throw new RangeError("Dataset is too large: " + key);
  }
  const save = db.prepare(`
    INSERT INTO pos_datasets (dataset_key, dataset_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(dataset_key) DO UPDATE SET
      dataset_json = excluded.dataset_json,
      updated_at = excluded.updated_at
  `);
  const transaction = db.transaction(() => {
    for (const key of allowedDatasets) save.run(key, JSON.stringify(convertMoneyFields(key, datasets[key], "toFils")), Date.now());
  });
  transaction();
  return readPosData();
}

export const posDatasetKeys = allowedDatasets;


export function completeSaleAtomically(sale) {
  if (!sale || typeof sale !== "object" || typeof sale.receiptNumber !== "string" || !sale.receiptNumber.trim() || !Array.isArray(sale.items) || sale.items.length === 0) {
    throw new TypeError("A valid sale with at least one item is required.");
  }

  const transaction = db.transaction(() => {
    const datasets = readPosData();
    if (datasets.sales.some((item) => item.receiptNumber === sale.receiptNumber)) {
      throw new Error("This receipt number has already been used.");
    }

    const quantities = new Map();
    for (const item of sale.items) {
      if (!Number.isInteger(item.id) || !Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new TypeError("Sale items must have valid product IDs and whole-number quantities.");
      }
      quantities.set(item.id, (quantities.get(item.id) || 0) + item.quantity);
    }

    const productsById = new Map(datasets.products.map((product) => [product.id, product]));
    for (const [productId, quantity] of quantities) {
      const product = productsById.get(productId);
      if (!product || !Number.isInteger(product.stock) || product.stock < quantity) {
        throw new Error("Insufficient stock for product ID " + productId + ".");
      }
    }

    let movementId = datasets.stockMovements.reduce((max, movement) => Math.max(max, Number(movement.id) || 0), 0);
    for (const [productId, quantity] of quantities) {
      const product = productsById.get(productId);
      const previousStock = product.stock;
      product.stock -= quantity;
      datasets.stockMovements.unshift({
        id: ++movementId,
        productId,
        productName: product.name,
        action: "Sale",
        change: -quantity,
        previousStock,
        newStock: product.stock,
        reason: "Receipt " + sale.receiptNumber,
        date: sale.date
      });
    }

    datasets.sales.unshift(sale);
    writePosData(datasets);
    return readPosData();
  });

  return transaction();
}
