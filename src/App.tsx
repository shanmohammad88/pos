import { useEffect, useState, useRef, type FormEvent } from "react";
import JsBarcode from "jsbarcode";

declare global {
  interface Window {
    posPrint?: {
      print: (request: {
        html: string;
        printerType: "receipt" | "label";
        pageSize: { width: number; height: number };
        printerName?: string;
        copies?: number;
      }) => Promise<{ success: boolean; printer: string }>;
      getPrinters?: () => Promise<string[]>;
    };
  }
}

type Page = "Dashboard" | "Billing" | "Products" | "Inventory" | "Customers" | "Barcode Labels" | "Sales History" | "Returns & Refunds" | "Expenses & Profit Reports" | "Settings";

const navigation: { label: Page; icon: string; group: string }[] = [
  { label: "Dashboard", icon: "▦", group: "WORKSPACE" },
  { label: "Billing", icon: "▤", group: "WORKSPACE" },
  { label: "Products", icon: "▧", group: "CATALOGUE" },
  { label: "Inventory", icon: "▥", group: "CATALOGUE" },
  { label: "Customers", icon: "♙", group: "CATALOGUE" },
  { label: "Barcode Labels", icon: "▥", group: "TOOLS" },
  { label: "Sales History", icon: "◷", group: "TOOLS" },
  { label: "Returns & Refunds", icon: "↶", group: "TOOLS" },
  { label: "Expenses & Profit Reports", icon: "د.ك", group: "TOOLS" },
  { label: "Settings", icon: "⚙", group: "SYSTEM" },
];

const pageDescriptions: Record<Exclude<Page, "Dashboard">, string> = {
  Billing: "The checkout workspace will let you scan barcodes, add products, manage the cart, and complete payments.",
  Products: "Create and maintain product names, SKUs, barcodes, prices, tax rates, and categories.",
  Inventory: "Track stock quantities, record stock adjustments, and monitor low-stock products.",
  Customers: "Manage customer contact details and review their purchase history.",
  "Barcode Labels": "Choose a label size, arrange barcode details, and prepare sheets for your label printer.",
  "Sales History": "Review completed sales, payment methods, refunds, and printable receipts.",
  "Returns & Refunds": "Process full or partial item returns, issue refunds, and restore returned stock.",
  "Expenses & Profit Reports": "Record operating expenses and review revenue, cost of goods sold, gross profit, and net profit.",
  Settings: "Configure your store details, currency, tax rules, receipt layout, and data backups.",
};


type Product = { id: number; name: string; barcode: string; price: number; purchasePrice: number; stock: number; category: string };
type CartItem = Product & { quantity: number };
type Customer = { id: number; name: string; phone: string; email: string; createdAt: number };
type CompletedSale = { receiptNumber: string; date: string; createdAt: number; items: CartItem[]; subtotal: number; discount: number; tax: number; total: number; paymentMethod: string; amountReceived: number; change: number; customerId?: number | null; customerName?: string; customerPhone?: string };
type StockMovement = { id: number; productId: number; productName: string; action: string; change: number; previousStock: number; newStock: number; reason: string; date: string };
type ReturnedItem = { productId: number; productName: string; quantity: number; unitRefund: number; amount: number };
type ReturnRecord = { returnNumber: string; originalReceipt: string; date: string; createdAt: number; items: ReturnedItem[]; refundTotal: number; refundMethod: string; reason: string };
type ExpenseRecord = { id: number; date: string; createdAt: number; category: string; description: string; amount: number; paymentMethod: string };


let SHOP_CURRENCY = "KWD";
let SHOP_LOCALE = "en-KW";
let ACTIVE_SHOP_NAME = "My Shop";
type ShopSettings = { shopName:string; address:string; phone:string; email:string; taxNumber:string; currencyCode:string; currencyLocale:string; receiptWidth:number; receiptTemplate:string; labelWidth:number; labelHeight:number; labelGap:number; labelTemplate:string; receiptPrinter:string; labelPrinter:string; receiptCopies:number; receiptFooter:string };
const DEFAULT_SETTINGS: ShopSettings = { shopName:"My Shop", address:"", phone:"", email:"", taxNumber:"", currencyCode:"KWD", currencyLocale:"en-KW", receiptWidth:80, receiptTemplate:"thermal", labelWidth:31.75, labelHeight:25.9, labelGap:3.18, labelTemplate:"name-barcode-price", receiptPrinter:"", labelPrinter:"", receiptCopies:1, receiptFooter:"Thank you for shopping!" };

// KWD has 1,000 fils per dinar. Keep billing arithmetic in whole fils.
function toFils(amount: number): number {
  return Number.isFinite(amount) ? Math.round((amount + Number.EPSILON) * 1000) : 0;
}

function fromFils(fils: number): number {
  return fils / 1000;
}

function formatCurrency(amount: number) {
  return new Intl.NumberFormat(SHOP_LOCALE, {
    style: "currency",
    currency: SHOP_CURRENCY,
    currencyDisplay: "code",
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  }).format(fromFils(toFils(amount)));
}


async function sendToPrinter(
  html: string,
  printerType: "receipt" | "label",
  pageSize: { width: number; height: number },
  printerName: string,
  copies: number = 1
) {
  if (!window.posPrint) {
    window.alert("Direct printing is available in the installed Windows POS application.");
    return;
  }
  try {
    await window.posPrint.print({ html, printerType, pageSize, printerName, copies });
  } catch (error) {
    window.alert(error instanceof Error ? error.message : "Printing failed. Check the printer and try again.");
  }
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

function receiptDimensions(settings: ShopSettings, itemCount: number) {
  if (settings.receiptTemplate === "invoice") return { width: 210000, height: 297000, cssWidth: 186 };
  const widthMm = settings.receiptWidth === 58 ? 58 : 80;
  const detailRows = [settings.address, settings.phone, settings.email, settings.taxNumber].filter(Boolean).length;
  const heightMm = Math.max(120, 72 + itemCount * 9 + detailRows * 6);
  return { width: widthMm * 1000, height: heightMm * 1000, cssWidth: widthMm - 8 };
}

function createReceiptHtml(sale: CompletedSale, settings: ShopSettings) {
  const dimensions = receiptDimensions(settings, sale.items.length);
  const invoice = settings.receiptTemplate === "invoice";
  const compact = settings.receiptTemplate === "compact";
  const shopDetails = [settings.address, settings.phone, settings.email, settings.taxNumber ? "Tax / VAT: " + settings.taxNumber : ""]
    .filter(Boolean).map(escapeHtml).join("<br>");
  const rows = sale.items.map((item) =>
    "<tr><td>" + escapeHtml(item.name) + " × " + item.quantity + "</td><td>" +
    formatCurrency(fromFils(toFils(item.price) * item.quantity)) + "</td></tr>"
  ).join("");
  const customerRows = sale.customerId
    ? "<p><span>Customer</span><strong>" + escapeHtml(sale.customerName ?? "") + "</strong></p><p><span>Phone</span><strong>" + escapeHtml(sale.customerPhone ?? "") + "</strong></p>"
    : "";
  const cashRows = sale.paymentMethod === "Cash"
    ? "<p><span>Cash received</span><strong>" + formatCurrency(sale.amountReceived) + "</strong></p><p><span>Change</span><strong>" + formatCurrency(sale.change) + "</strong></p>"
    : "";
  const pageRule = "@page{size:" + dimensions.width / 1000 + "mm " + dimensions.height / 1000 + "mm;margin:0}";
  const contentWidth = dimensions.cssWidth + "mm";
  const fontSize = invoice ? "12px" : compact ? "10px" : "12px";
  const headingSize = invoice ? "24px" : compact ? "15px" : "18px";
  const thankYou = escapeHtml(settings.receiptFooter || "Thank you for shopping!");
  return "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Receipt " + escapeHtml(sale.receiptNumber) + "</title><style>" +
    pageRule + "*{box-sizing:border-box}html,body{margin:0;padding:0;color:#222;font-family:Arial,sans-serif;font-size:" + fontSize + ";line-height:1.4}.receipt{width:" + (invoice ? "100%" : contentWidth) + ";margin:0 auto;padding:" + (invoice ? "0" : "2mm") + "}h1{font-size:" + headingSize + ";text-align:center;margin:0 0 3px} .shop-details{text-align:center;font-size:" + (invoice ? "11px" : "9px") + ";line-height:1.35}.subtitle{text-align:center;margin:7px 0 12px;font-weight:bold}.rule{border-top:1px dashed #777;margin:8px 0}p{display:flex;justify-content:space-between;gap:8px;margin:5px 0}p span{color:#555}p strong{text-align:right}table{width:100%;border-collapse:collapse}td{padding:4px 0;vertical-align:top}td:last-child{text-align:right;white-space:nowrap}.total{font-size:" + (invoice ? "16px" : "14px") + ";font-weight:bold;border-top:1px solid #222;padding-top:8px}.thanks{text-align:center;display:block;margin-top:13px;font-weight:bold;white-space:pre-wrap}@media print{html,body{margin:0;padding:0}}" +
    "</style></head><body><main class=\"receipt\"><h1>" + escapeHtml(settings.shopName || "My Shop") + "</h1>" +
    (shopDetails ? "<div class=\"shop-details\">" + shopDetails + "</div>" : "") +
    "<div class=\"subtitle\">SALES RECEIPT</div><div class=\"rule\"></div><p><span>Receipt</span><strong>" + escapeHtml(sale.receiptNumber) + "</strong></p><p><span>Date</span><strong>" + escapeHtml(sale.date) + "</strong></p>" +
    customerRows + "<div class=\"rule\"></div><table><tbody>" + rows + "</tbody></table><div class=\"rule\"></div>" +
    "<p><span>Subtotal</span><strong>" + formatCurrency(sale.subtotal) + "</strong></p><p><span>Discount</span><strong>-" + formatCurrency(sale.discount) + "</strong></p><p><span>Tax</span><strong>" + formatCurrency(sale.tax) + "</strong></p><p class=\"total\"><span>TOTAL</span><strong>" + formatCurrency(sale.total) + "</strong></p><p><span>Payment</span><strong>" + escapeHtml(sale.paymentMethod) + "</strong></p>" +
    cashRows + "<div class=\"rule\"></div><div class=\"thanks\">" + thankYou + "</div></main></body></html>";
}

function createReturnReceiptHtml(record: ReturnRecord, settings: ShopSettings) {
  const dimensions = receiptDimensions(settings, record.items.length);
  const invoice = settings.receiptTemplate === "invoice";
  const shopDetails = [settings.address, settings.phone, settings.email, settings.taxNumber ? "Tax / VAT: " + settings.taxNumber : ""]
    .filter(Boolean).map(escapeHtml).join("<br>");
  const rows = record.items.map((item) =>
    "<tr><td>" + escapeHtml(item.productName) + " × " + item.quantity + "</td><td>" + formatCurrency(item.amount) + "</td></tr>"
  ).join("");
  const pageRule = "@page{size:" + dimensions.width / 1000 + "mm " + dimensions.height / 1000 + "mm;margin:0}";
  return "<!doctype html><html><head><meta charset=\"utf-8\"><title>Return " + escapeHtml(record.returnNumber) + "</title><style>" +
    pageRule + "*{box-sizing:border-box}html,body{margin:0;padding:0;color:#222;font:12px/1.4 Arial,sans-serif}.receipt{width:" + (invoice ? "100%" : dimensions.cssWidth + "mm") + ";margin:auto;padding:" + (invoice ? "0" : "2mm") + "}h1,.heading{text-align:center}"h1{font-size:18px;margin:0}.shop-details{text-align:center;font-size:9px}.heading{font-weight:bold;margin:8px 0}.rule{border-top:1px dashed #777;margin:8px 0}.meta,.total{display:flex;justify-content:space-between;gap:8px;margin:5px 0}table{width:100%;border-collapse:collapse}td{padding:4px 0;vertical-align:top}td:last-child{text-align:right;white-space:nowrap}.total{font-weight:bold;border-top:1px solid #222;padding-top:8px}.thanks{text-align:center;margin-top:12px;font-weight:bold}" +
    "</style></head><body><main class=\"receipt\"><h1>" + escapeHtml(settings.shopName || "My Shop") + "</h1>" +
    (shopDetails ? "<div class=\"shop-details\">" + shopDetails + "</div>" : "") +
    "<div class=\"heading\">RETURN / REFUND RECEIPT</div><div class=\"rule\"></div><div class=\"meta\"><span>Return ID</span><strong>" + escapeHtml(record.returnNumber) + "</strong></div><div class=\"meta\"><span>Original sale</span><strong>" + escapeHtml(record.originalReceipt) + "</strong></div><div class=\"meta\"><span>Date</span><strong>" + escapeHtml(record.date) + "</strong></div><div class=\"rule\"></div><table><tbody>" + rows + "</tbody></table><div class=\"rule\"></div><div class=\"total\"><span>REFUND TOTAL</span><strong>" + formatCurrency(record.refundTotal) + "</strong></div><div class=\"meta\"><span>Refund method</span><strong>" + escapeHtml(record.refundMethod) + "</strong></div><div class=\"meta\"><span>Reason</span><strong>" + escapeHtml(record.reason) + "</strong></div><div class=\"rule\"></div><div class=\"thanks\">" + escapeHtml(settings.receiptFooter || "Return recorded. Thank you.") + "</div></main></body></html>";
}

function downloadReceipt(sale: CompletedSale, settings: ShopSettings) {
  const file = new Blob([createReceiptHtml(sale, settings)], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = (settings.shopName || "POS").replace(/[^a-z0-9]+/gi, "-") + "-" + sale.receiptNumber + ".html";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function printReceipt(sale: CompletedSale, settings: ShopSettings) {
  const pageSize = receiptDimensions(settings, sale.items.length);
  void sendToPrinter(createReceiptHtml(sale, settings), "receipt", { width: pageSize.width, height: pageSize.height }, settings.receiptPrinter, settings.receiptCopies);
}

function printReturnReceipt(record: ReturnRecord, settings: ShopSettings) {
  const pageSize = receiptDimensions(settings, record.items.length);
  void sendToPrinter(createReturnReceiptHtml(record, settings), "receipt", { width: pageSize.width, height: pageSize.height }, settings.receiptPrinter, settings.receiptCopies);
}

function BillingPage({ products, customers, settings, onCompleteSale, onExit }: { products: Product[]; customers: Customer[]; settings: ShopSettings; onExit: () => void; onCompleteSale: (sale: CompletedSale) => Promise<{ products: Product[]; customers: Customer[]; sales: CompletedSale[]; returns: ReturnRecord[]; expenses: ExpenseRecord[]; stockMovements: StockMovement[] }> }) {
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [message, setMessage] = useState("");
  const [discountInput, setDiscountInput] = useState("0");
  const [taxRateInput, setTaxRateInput] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [amountReceivedInput, setAmountReceivedInput] = useState("");
  const [completedSale, setCompletedSale] = useState<CompletedSale | null>(null);
  const [customerIdInput, setCustomerIdInput] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  const filteredProducts = products.filter((product) =>
    product.name.toLowerCase().includes(search.trim().toLowerCase()) ||
    product.barcode.includes(search.trim())
  );

  function addProduct(product: Product) {
    if (product.stock < 1) {
      setMessage("This product is out of stock.");
      return;
    }
    const existing = cart.find((item) => item.id === product.id);
    if (existing && existing.quantity >= product.stock) {
      setMessage("You cannot add more than the available stock.");
      return;
    }
    setCart((current) => {
      const currentItem = current.find((item) => item.id === product.id);
      if (currentItem) {
        return current.map((item) => item.id === product.id ? { ...item, quantity: item.quantity + 1 } : item);
      }
      return [...current, { ...product, quantity: 1 }];
    });
    setMessage(product.name + " added to cart.");
    setSearch("");
    // Keep the scan field ready for the next USB or Bluetooth scanner input.
    searchInputRef.current?.focus();
  }

  function changeQuantity(productId: number, change: number) {
    setCart((current) => current
      .map((item) => item.id === productId ? { ...item, quantity: item.quantity + change } : item)
      .filter((item) => item.quantity > 0 && item.quantity <= item.stock));
  }

  const subtotalFils = cart.reduce((sum, item) => sum + toFils(item.price) * item.quantity, 0);
  const itemCount = cart.reduce((total, item) => total + item.quantity, 0);
  const discountInputFils = Math.max(0, toFils(Number(discountInput) || 0));
  const discountFils = Math.min(subtotalFils, discountInputFils);
  const taxRateMilliPercent = Math.round(Math.min(100, Math.max(0, Number(taxRateInput) || 0)) * 1000);
  const taxableFils = subtotalFils - discountFils;
  const taxFils = Math.round(taxableFils * taxRateMilliPercent / 100000);
  const totalFils = taxableFils + taxFils;
  const amountReceivedFils = paymentMethod === "Cash" ? Math.max(0, toFils(Number(amountReceivedInput) || 0)) : totalFils;
  const changeFils = Math.max(0, amountReceivedFils - totalFils);
  const subtotal = fromFils(subtotalFils);
  const discount = fromFils(discountFils);
  const tax = fromFils(taxFils);
  const total = fromFils(totalFils);
  const amountReceived = fromFils(amountReceivedFils);
  const changeDue = fromFils(changeFils);

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const exactBarcode = products.find((product) => product.barcode === search.trim());
    if (exactBarcode) {
      addProduct(exactBarcode);
    } else if (filteredProducts.length === 1) {
      addProduct(filteredProducts[0]);
    } else if (filteredProducts.length === 0) {
      setMessage("No matching product found. Check the name or barcode.");
    }
  }

  return (
    <div className="billing-page">
      <div className="billing-heading">
        <div><p className="eyebrow">CHIC BY TOTO · POINT OF SALE</p><h1>Sales</h1><p className="page-subtitle">Scan a barcode or tap a product. The screen is ready for cashier use.</p></div>
        <button type="button" className="exit-sales-button" onClick={onExit}>Exit sales screen</button>
      </div>

      <div className="billing-layout">
        <section className="content-card product-picker">
          <div className="billing-section-heading"><div><h2>Add products</h2><p>Search by product name or barcode number.</p></div><span className="result-count">{filteredProducts.length} products</span></div>
          <form className="product-search" onSubmit={handleSearchSubmit}>
            <span aria-hidden="true">⌕</span>
            <input ref={searchInputRef} autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Scan barcode or search products..." aria-label="Search products by name or barcode" />
            <button type="submit">Add</button>
          </form>
          <p className="scanner-help">USB or Bluetooth scanner: use HID keyboard mode and set the scan suffix to Enter.</p>
          {message && <p className="billing-message" role="status">{message}</p>}
          <div className="product-results">
            {filteredProducts.map((product) => (
              <button className="product-result" key={product.id} onClick={() => addProduct(product)}>
                <span className="product-placeholder" aria-hidden="true">▦</span>
                <span className="product-result-copy"><strong>{product.name}</strong><small>{product.barcode} · {product.stock} in stock</small></span>
                <span className="product-result-price">{formatCurrency(product.price)}</span>
                <span className="add-product-mark" aria-hidden="true">＋</span>
              </button>
            ))}
            {filteredProducts.length === 0 && <div className="empty-search"><strong>No products found</strong><span>Try another product name or barcode.</span></div>}
          </div>
        </section>

        <section className="content-card cart-panel">
          <div className="billing-section-heading"><div><h2>Current bill</h2><p>{itemCount} item{itemCount === 1 ? "" : "s"} in cart</p></div><button className="clear-cart" onClick={() => { setCart([]); setMessage("Cart cleared."); }}>Clear</button></div>
          {cart.length === 0 ? (
            <div className="empty-cart"><span className="empty-cart-icon">▤</span><strong>Your cart is empty</strong><span>Search or scan a product to start a sale.</span></div>
          ) : (
            <div className="cart-items">
              {cart.map((item) => (
                <div className="cart-item" key={item.id}>
                  <div className="cart-item-main"><strong>{item.name}</strong><small>{formatCurrency(item.price)} each</small></div>
                  <div className="quantity-control">
                    <button aria-label={"Decrease " + item.name + " quantity"} onClick={() => changeQuantity(item.id, -1)}>−</button>
                    <span>{item.quantity}</span>
                    <button aria-label={"Increase " + item.name + " quantity"} onClick={() => changeQuantity(item.id, 1)} disabled={item.quantity >= item.stock}>＋</button>
                  </div>
                  <strong className="cart-line-total">{formatCurrency(item.price * item.quantity)}</strong>
                  <button className="remove-item" aria-label={"Remove " + item.name} onClick={() => setCart((current) => current.filter((entry) => entry.id !== item.id))}>×</button>
                </div>
              ))}
            </div>
          )}
          <div className="bill-summary">
            <label className="billing-field"><span>Customer</span><select value={customerIdInput} onChange={(event) => setCustomerIdInput(event.target.value)}><option value="">Walk-in customer</option>{customers.map((customer) => <option key={customer.id} value={String(customer.id)}>{customer.name} · {customer.phone}</option>)}</select></label>
            <div><span>Subtotal</span><strong>{formatCurrency(subtotal)}</strong></div>
            <label className="billing-field"><span>Discount (KWD)</span><input type="number" min="0" max={subtotal} step="0.001" value={discountInput} onChange={(event) => setDiscountInput(event.target.value)} disabled={cart.length === 0} /></label>
            <label className="billing-field"><span>Tax (%)</span><input type="number" min="0" max="100" step="0.001" value={taxRateInput} onChange={(event) => setTaxRateInput(event.target.value)} disabled={cart.length === 0} /></label>
            <div><span>Tax amount</span><strong>{formatCurrency(tax)}</strong></div>
            <div className="bill-total"><span>Amount due</span><strong>{formatCurrency(total)}</strong></div>
            <div className="payment-fields">
              <label className="billing-field"><span>Payment method</span><select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}><option>Cash</option><option>Card</option><option>UPI</option></select></label>
              {paymentMethod === "Cash" && <label className="billing-field"><span>Cash received (KWD)</span><input type="number" min="0" step="0.001" value={amountReceivedInput} onChange={(event) => setAmountReceivedInput(event.target.value)} placeholder="Enter amount received" disabled={cart.length === 0} /></label>}
            </div>
            {paymentMethod === "Cash" && <div className="change-row"><span>Change to return</span><strong>{formatCurrency(changeDue)}</strong></div>}
            <button className="checkout-button" disabled={cart.length === 0} onClick={async (event) => {
              const button = event.currentTarget;
              if (button.disabled) return;
              button.disabled = true;
              if (paymentMethod === "Cash" && amountReceived < total) {
                setMessage("Cash received is less than the amount due.");
                button.disabled = false;
                return;
              }
              const createdAt = Date.now();
              const selectedCustomer = customers.find((customer) => String(customer.id) === customerIdInput);
              const sale: CompletedSale = { receiptNumber: "POS-" + createdAt, date: new Date(createdAt).toLocaleString("en-KW"), createdAt, items: cart.map((item) => ({ ...item })), subtotal, discount, tax, total, paymentMethod, amountReceived, change: changeDue, customerId: selectedCustomer?.id ?? null, customerName: selectedCustomer?.name ?? "Walk-in customer", customerPhone: selectedCustomer?.phone ?? "" };
              try {
                await onCompleteSale(sale);
                setCompletedSale(sale);
                setCart([]);
                setAmountReceivedInput("");
                setDiscountInput("0");
                setTaxRateInput("0");
                setCustomerIdInput("");
                setMessage("");
              } catch (error) {
                setMessage(error instanceof Error ? error.message : "Sale could not be saved. No sale was completed.");
              } finally {
                button.disabled = false;
              }
            }}>Complete sale <span>→</span></button>
            <p className="payment-note">Completed bills are saved in the local SQLite database and can be reviewed in Sales History.</p>
          </div>
          {completedSale && (
            <div className="receipt-overlay" role="dialog" aria-modal="true" aria-labelledby="receipt-title">
              <div className="receipt-dialog">
                <div className="receipt-actions"><strong id="receipt-title">Sale completed</strong><button onClick={() => setCompletedSale(null)} aria-label="Close receipt">×</button></div>
                <div className="receipt-paper">
                  <h2>{ACTIVE_SHOP_NAME}</h2><p>SALES RECEIPT</p>
                  <div className="receipt-rule" />
                  <div className="receipt-meta"><span>Receipt</span><strong>{completedSale.receiptNumber}</strong></div>
                  <div className="receipt-meta"><span>Date</span><strong>{completedSale.date}</strong></div>
                  {completedSale.customerId && <><div className="receipt-meta"><span>Customer</span><strong>{completedSale.customerName}</strong></div><div className="receipt-meta"><span>Phone</span><strong>{completedSale.customerPhone}</strong></div></>}
                  <div className="receipt-rule" />
                  {completedSale.items.map((item) => <div className="receipt-line" key={item.id}><span>{item.name} × {item.quantity}</span><strong>{formatCurrency(item.price * item.quantity)}</strong></div>)}
                  <div className="receipt-rule" />
                  <div className="receipt-line"><span>Subtotal</span><strong>{formatCurrency(completedSale.subtotal)}</strong></div>
                  <div className="receipt-line"><span>Discount</span><strong>-{formatCurrency(completedSale.discount)}</strong></div>
                  <div className="receipt-line"><span>Tax</span><strong>{formatCurrency(completedSale.tax)}</strong></div>
                  <div className="receipt-line receipt-grand-total"><span>TOTAL</span><strong>{formatCurrency(completedSale.total)}</strong></div>
                  <div className="receipt-line"><span>Payment</span><strong>{completedSale.paymentMethod}</strong></div>
                  {completedSale.paymentMethod === "Cash" && <><div className="receipt-line"><span>Cash received</span><strong>{formatCurrency(completedSale.amountReceived)}</strong></div><div className="receipt-line"><span>Change</span><strong>{formatCurrency(completedSale.change)}</strong></div></>}
                  <div className="receipt-rule" /><p className="receipt-thanks">Thank you for shopping!</p>
                </div>
                <div className="receipt-footer-actions"><button className="secondary-action" onClick={() => downloadReceipt(completedSale, settings)}>Download receipt</button><button className="checkout-button" onClick={() => printReceipt(completedSale, settings)}>Print receipt</button></div><button className="receipt-close-action" onClick={() => setCompletedSale(null)}>New sale</button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}


function ProductsPage({ products, onSave, onDelete }: { products: Product[]; onSave: (product: Product) => void; onDelete: (id: number) => void }) {
  const emptyForm = { name: "", barcode: "", category: "General", purchasePrice: "", price: "", stock: "" };
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const filtered = products.filter((product) => product.name.toLowerCase().includes(search.toLowerCase()) || product.barcode.toLowerCase().includes(search.toLowerCase()) || product.category.toLowerCase().includes(search.toLowerCase()));

  function resetForm() { setForm(emptyForm); setEditingId(null); setError(""); }
  function submitProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = form.name.trim();
    const barcode = form.barcode.trim();
    const purchasePrice = Number(form.purchasePrice);
    const price = Number(form.price);
    const stock = Number(form.stock);
    if (!name || !barcode || !form.category.trim()) { setError("Enter a product name, barcode and category."); return; }
    if (!Number.isFinite(purchasePrice) || purchasePrice < 0 || !Number.isFinite(price) || price <= 0 || !Number.isInteger(stock) || stock < 0) { setError("Enter valid prices and a whole-number stock quantity (zero or more)."); return; }
    if (products.some((product) => product.barcode.toLowerCase() === barcode.toLowerCase() && product.id !== editingId)) { setError("This barcode is already assigned to another product."); return; }
    const existingProduct = products.find((product) => product.id === editingId);
    onSave({ id: editingId ?? Date.now(), name, barcode, category: form.category.trim(), purchasePrice, price, stock: editingId === null ? stock : existingProduct?.stock ?? stock });
    setMessage(editingId === null ? "Product added to your catalogue." : "Product changes saved.");
    resetForm();
  }
  function startEdit(product: Product) {
    setEditingId(product.id);
    setForm({ name: product.name, barcode: product.barcode, category: product.category, purchasePrice: String(product.purchasePrice ?? 0), price: String(product.price), stock: String(product.stock) });
    setError(""); setMessage("");
  }

  return (
    <div className="products-page">
      <div className="page-heading"><div><p className="eyebrow">PRODUCT CATALOGUE</p><h1>Products</h1><p className="page-subtitle">Create products, maintain prices and assign barcodes for checkout.</p></div><span className="date-chip">{products.length} products</span></div>
      <div className="product-management-layout">
        <section className="content-card product-form-card">
          <div className="card-heading"><div><h2>{editingId === null ? "Add a product" : "Edit product"}</h2><p>Fields marked with * are required.</p></div></div>
          <form className="catalogue-form" onSubmit={submitProduct}>
            <label>Product name *<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Basmati Rice 5 kg" /></label>
            <label>Barcode *<div className="barcode-input-actions"><input required value={form.barcode} onChange={(event) => setForm({ ...form, barcode: event.target.value })} placeholder="Generate or enter barcode" /><button className="secondary-action" type="button" disabled={editingId !== null} onClick={() => { const used = new Set(products.map((product) => product.barcode)); let next = 200000000001; while (used.has(String(next))) next += 1; setForm((current) => ({ ...current, barcode: String(next) })); setError(""); setMessage("Unique internal barcode generated. Save the product, then print its label."); }}>Generate barcode</button></div></label>
            <label>Category *<input required value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} /></label>
            <div className="catalogue-two-fields">
              <label>Purchase price (KWD)<input required type="number" min="0" step="0.001" value={form.purchasePrice} onChange={(event) => setForm({ ...form, purchasePrice: event.target.value })} /></label>
              <label>Selling price (KWD) *<input required type="number" min="0.01" step="0.001" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} /></label>
            </div>
            <label>{editingId === null ? "Opening stock (units) *" : "Current stock (manage this in Inventory)"}<input required type="number" min="0" step="1" value={form.stock} disabled={editingId !== null} onChange={(event) => setForm({ ...form, stock: event.target.value })} /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            {message && <p className="form-success" role="status">{message}</p>}
            <div className="form-actions"><button className="checkout-button" type="submit">{editingId === null ? "Add product" : "Save changes"}</button>{editingId !== null && <button className="secondary-action" type="button" onClick={resetForm}>Cancel</button>}</div>
          </form>
        </section>
        <section className="content-card catalogue-list-card">
          <div className="card-heading"><div><h2>Product catalogue</h2><p>Products are shared with the Billing screen.</p></div></div>
          <input className="catalogue-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, barcode or category..." aria-label="Search product catalogue" />
          <div className="catalogue-table-wrap"><table className="catalogue-table">
            <thead><tr><th>PRODUCT</th><th>BARCODE</th><th>SELLING PRICE</th><th>STOCK</th><th>ACTIONS</th></tr></thead>
            <tbody>{filtered.map((product) => <tr key={product.id}>
              <td><strong>{product.name}</strong><small>{product.category} · Cost {formatCurrency(product.purchasePrice ?? 0)}</small></td>
              <td className="barcode-cell">{product.barcode}</td><td>{formatCurrency(product.price)}</td><td>{product.stock}</td>
              <td><div className="table-actions"><button type="button" onClick={() => startEdit(product)}>Edit</button><button type="button" className="delete-product" onClick={() => { if (window.confirm("Delete " + product.name + " from the catalogue?")) { onDelete(product.id); if (editingId === product.id) resetForm(); setMessage("Product deleted."); } }}>Delete</button></div></td>
            </tr>)}{filtered.length === 0 && <tr><td colSpan={5} className="catalogue-empty">No products match your search.</td></tr>}</tbody>
          </table></div>
        </section>
      </div>
    </div>
  );
}


function InventoryPage({ products, movements, onApply }: { products: Product[]; movements: StockMovement[]; onApply: (productId: number, action: string, quantity: number, reason: string) => boolean }) {
  const [productId, setProductId] = useState(products[0]?.id ? String(products[0].id) : "");
  const [action, setAction] = useState("Stock in");
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const lowStockProducts = products.filter((product) => product.stock <= 5);
  const selectedProduct = products.find((product) => product.id === Number(productId));

  function submitAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(quantity);
    if (!selectedProduct) { setError("Select a product."); return; }
    if (!Number.isInteger(amount) || amount < (action === "Set quantity" ? 0 : 1)) {
      setError(action === "Set quantity" ? "Enter a whole-number stock quantity (zero or more)." : "Enter a whole-number quantity greater than zero.");
      return;
    }
    if (!reason.trim()) { setError("Enter a reason for this stock movement."); return; }
    if (!onApply(selectedProduct.id, action, amount, reason.trim())) {
      setError(action === "Stock out" ? "Stock out quantity cannot be greater than current stock." : "This stock update could not be saved.");
      return;
    }
    setError("");
    setMessage("Inventory updated successfully.");
    setQuantity("1");
    setReason("");
  }

  return (
    <div className="inventory-page">
      <div className="page-heading"><div><p className="eyebrow">STOCK CONTROL</p><h1>Inventory</h1><p className="page-subtitle">Receive stock, record losses and corrections, and review stock movement history.</p></div><span className="date-chip">{products.reduce((sum, product) => sum + product.stock, 0)} units in stock</span></div>
      <div className="inventory-metrics">
        <article className="metric-card"><div className="metric-top"><span>Total products</span><span className="metric-icon">▧</span></div><strong className="metric-value">{products.length}</strong><p>Items in your catalogue</p></article>
        <article className="metric-card"><div className="metric-top"><span>Total units</span><span className="metric-icon">▥</span></div><strong className="metric-value">{products.reduce((sum, product) => sum + product.stock, 0)}</strong><p>Current on-hand quantity</p></article>
        <article className="metric-card"><div className="metric-top"><span>Low stock</span><span className="metric-icon">!</span></div><strong className="metric-value">{lowStockProducts.length}</strong><p>At or below 5 units</p></article>
        <article className="metric-card"><div className="metric-top"><span>Movements</span><span className="metric-icon">↕</span></div><strong className="metric-value">{movements.length}</strong><p>Recorded stock changes</p></article>
      </div>
      <div className="inventory-layout">
        <section className="content-card inventory-adjust-card">
          <div className="card-heading"><div><h2>Update stock</h2><p>Every manual change needs a reason.</p></div></div>
          <form className="catalogue-form" onSubmit={submitAdjustment}>
            <label>Product<select value={productId} onChange={(event) => setProductId(event.target.value)} required><option value="">Select a product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name} ({product.stock} in stock)</option>)}</select></label>
            {selectedProduct && <div className="inventory-current-stock"><span>Current stock</span><strong>{selectedProduct.stock} units</strong></div>}
            <label>Movement type<select value={action} onChange={(event) => setAction(event.target.value)}><option>Stock in</option><option>Stock out</option><option>Set quantity</option></select></label>
            <label>{action === "Set quantity" ? "New stock quantity" : "Quantity (units)"}<input type="number" min={action === "Set quantity" ? "0" : "1"} step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} required /></label>
            <label>Reason *<input value={reason} onChange={(event) => setReason(event.target.value)} placeholder={action === "Stock in" ? "e.g. Supplier delivery / purchase" : action === "Stock out" ? "e.g. Damaged, expired or internal use" : "e.g. Physical stock count correction"} required /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            {message && <p className="form-success" role="status">{message}</p>}
            <button className="checkout-button" type="submit" disabled={products.length === 0}>Save stock movement</button>
          </form>
        </section>
        <section className="content-card low-stock-card">
          <div className="card-heading"><div><h2>Low-stock products</h2><p>Products with 5 units or fewer.</p></div><span className="progress-label">{lowStockProducts.length} items</span></div>
          {lowStockProducts.length ? <div className="inventory-table-wrap"><table className="catalogue-table"><thead><tr><th>PRODUCT</th><th>BARCODE</th><th>ON HAND</th></tr></thead><tbody>{lowStockProducts.map((product) => <tr key={product.id}><td><strong>{product.name}</strong><small>{product.category}</small></td><td className="barcode-cell">{product.barcode}</td><td><span className="low-stock-quantity">{product.stock}</span></td></tr>)}</tbody></table></div> : <div className="inventory-empty">No low-stock products. All items are above 5 units.</div>}
        </section>
      </div>
      <section className="content-card movement-history-card">
        <div className="card-heading"><div><h2>Stock movement history</h2><p>Latest changes appear first. Sales are recorded automatically.</p></div><span className="progress-label">{movements.length} records</span></div>
        <div className="inventory-table-wrap"><table className="catalogue-table"><thead><tr><th>DATE</th><th>PRODUCT</th><th>TYPE</th><th>CHANGE</th><th>BEFORE</th><th>AFTER</th><th>REASON / REFERENCE</th></tr></thead>
          <tbody>{movements.length ? movements.map((movement) => <tr key={movement.id}><td>{movement.date}</td><td><strong>{movement.productName}</strong></td><td>{movement.action}</td><td className={movement.change < 0 ? "stock-change-negative" : "stock-change-positive"}>{movement.change > 0 ? "+" : ""}{movement.change}</td><td>{movement.previousStock}</td><td>{movement.newStock}</td><td>{movement.reason}</td></tr>) : <tr><td colSpan={7} className="catalogue-empty">No stock movements yet. Complete a sale or record a stock update.</td></tr>}</tbody>
        </table></div>
      </section>
    </div>
  );
}


function BarcodeGraphic({ value }: { value: string }) {
  const svgRef = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!svgRef.current || !value.trim()) return;
    try {
      JsBarcode(svgRef.current, value, { format: "CODE128", displayValue: true, font: "Arial", fontSize: 10, textMargin: 1, margin: 0, height: 34, width: 1.35, background: "#ffffff", lineColor: "#111111" });
    } catch {
      if (svgRef.current) svgRef.current.innerHTML = "";
    }
  }, [value]);
  return <svg ref={svgRef} className="barcode-graphic" role="img" aria-label={"Barcode " + value} />;
}

function BarcodeLabelsPage({ products, settings }: { products: Product[]; settings: ShopSettings }) {
  const [search, setSearch] = useState("");
  const [copies, setCopies] = useState<Record<number, number>>({});
  const filtered = products.filter((product) => product.name.toLowerCase().includes(search.toLowerCase()) || product.barcode.includes(search.trim()));
  const selected = products.filter((product) => (copies[product.id] ?? 0) > 0);
  const totalLabels = selected.reduce((sum, product) => sum + (copies[product.id] ?? 0), 0);
  const labels = selected.flatMap((product) => Array.from({ length: Math.min(copies[product.id] ?? 0, 500) }, (_, index) => ({ product, key: product.id + "-" + index })));
  const labelWidth = Math.max(10, Math.min(210, Number(settings.labelWidth) || 31.75));
  const labelHeight = Math.max(10, Math.min(297, Number(settings.labelHeight) || 25.9));
  const labelGap = Math.max(0, Math.min(20, Number(settings.labelGap) || 0));
  const labelPitch = labelHeight + labelGap;

  function createLabelsHtml() {
    const printLabels = Array.from(document.querySelectorAll(".barcode-print-label"));
    if (printLabels.length === 0) return null;
    const labelMarkup = printLabels.map((label) => label.outerHTML).join("");
    const templateClass = settings.labelTemplate || "name-barcode-price";
    const hideName = templateClass === "barcode-price" || templateClass === "barcode-only";
    const hidePrice = templateClass === "name-barcode" || templateClass === "barcode-only";
    const css = "@page{size:" + labelWidth + "mm " + labelPitch + "mm;margin:0}" +
      "*{box-sizing:border-box}html,body{margin:0;padding:0;width:" + labelWidth + "mm;background:#fff;color:#111;font-family:Arial,sans-serif}" +
      ".barcode-label{width:" + labelWidth + "mm;height:" + labelHeight + "mm;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:space-around;padding:1mm;margin:0;background:#fff;color:#111;page-break-after:always;break-after:page}" +
      ".barcode-label-name{display:" + (hideName ? "none" : "block") + ";width:100%;font-size:7pt;font-weight:700;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".barcode-graphic{display:block;width:96%;max-height:" + Math.max(5, labelHeight - 9) + "mm}" +
      ".barcode-label-price{display:" + (hidePrice ? "none" : "block") + ";font-size:7pt;font-weight:700;text-align:center}" +
      "@media print{html,body{margin:0;padding:0}}";
    return "<!doctype html><html><head><meta charset=\"utf-8\"><title>POS barcode labels</title><style>" + css + "</style></head><body>" + labelMarkup + "</body></html>";
  }

  function downloadLabels() {
    const html = createLabelsHtml();
    if (!html) return;
    const file = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = "POS-BARCODE-LABELS.html";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function printLabelsDirectly() {
    const html = createLabelsHtml();
    if (html) void sendToPrinter(html, "label", { width: Math.round(labelWidth * 1000), height: Math.round(labelPitch * 1000) }, settings.labelPrinter, 1);
  }

  return (
    <div className="barcode-labels-page">
      <div className="page-heading"><div><p className="eyebrow">PRINTING TOOLS</p><h1>Barcode labels</h1><p className="page-subtitle">Select products and print product stickers on your configured label printer.</p></div><span className="date-chip">{labelWidth} × {labelHeight} mm</span></div>
      <div className="barcode-labels-layout">
        <section className="content-card barcode-selection-card">
          <div className="card-heading"><div><h2>Select products</h2><p>Enter how many labels you need for each item.</p></div></div>
          <input className="catalogue-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search product name or barcode..." aria-label="Search products for barcode labels" />
          <div className="barcode-product-list">
            {filtered.map((product) => <div className="barcode-product-row" key={product.id}>
              <div className="barcode-product-copy"><strong>{product.name}</strong><small>{product.barcode} · {formatCurrency(product.price)}</small></div>
              <label className="barcode-copy-field"><span>Copies</span><input type="number" min="0" max="500" step="1" value={copies[product.id] ?? 0} onChange={(event) => setCopies((current) => ({ ...current, [product.id]: Math.min(500, Math.max(0, Math.floor(Number(event.target.value) || 0)) ) }))} /></label>
            </div>)}
            {filtered.length === 0 && <div className="inventory-empty">No matching products found.</div>}
          </div>
          <div className="barcode-print-summary"><span>{selected.length} products · {totalLabels} labels</span><div className="barcode-output-actions"><button className="secondary-action" type="button" disabled={totalLabels === 0} onClick={downloadLabels}>Download labels</button><button className="checkout-button" type="button" disabled={totalLabels === 0} onClick={printLabelsDirectly}>Print directly <span>→</span></button></div></div>
        </section>
        <section className="content-card barcode-instructions-card">
          <div className="card-heading"><div><h2>Printer setup</h2><p>Configured media dimensions and printer details.</p></div></div>
          <div className="printer-setting"><span>Label width</span><strong>{labelWidth} mm</strong></div>
          <div className="printer-setting"><span>Label height</span><strong>{labelHeight} mm</strong></div>
          <div className="printer-setting"><span>Gap / pitch addition</span><strong>{labelGap} mm</strong></div>
          <div className="printer-setting"><span>Printer</span><strong>{settings.labelPrinter || "Windows default printer"}</strong></div>
          <div className="printer-setting"><span>Barcode type</span><strong>Code 128</strong></div>
          <div className="printer-help"><strong>Before printing</strong><ol><li>Configure the same label width, height and gap in the Zebra Windows driver.</li><li>Use gap / web sensing for labels with a physical gap.</li><li>Calibrate the printer after loading the label roll.</li><li>Confirm the correct printer and media size with a one-label test before a full batch.</li></ol></div>
          <p className="printer-note">The configured page pitch includes label height plus the gap. Printer-driver media calibration must match the physical roll; software cannot replace printer calibration.</p>
        </section>
      </div>
      <section className="content-card barcode-preview-card">
        <div className="card-heading"><div><h2>Label preview</h2><p>Preview of the selected product sticker.</p></div></div>
        {selected[0] ? <div className="barcode-preview-stage"><div className="barcode-label" style={{ width: labelWidth + "mm", height: labelHeight + "mm" }}>
          {settings.labelTemplate !== "barcode-price" && settings.labelTemplate !== "barcode-only" && <div className="barcode-label-name">{selected[0].name}</div>}
          <BarcodeGraphic value={selected[0].barcode} />
          {settings.labelTemplate !== "name-barcode" && settings.labelTemplate !== "barcode-only" && <div className="barcode-label-price">{formatCurrency(selected[0].price)}</div>}
        </div></div> : <div className="inventory-empty">Choose a product and enter at least one copy to preview its label.</div>}
      </section>
      <div className="barcode-print-area" aria-hidden="true">
        {labels.map(({ product, key }) => <div className="barcode-label barcode-print-label" key={key}>
          {settings.labelTemplate !== "barcode-price" && settings.labelTemplate !== "barcode-only" && <div className="barcode-label-name">{product.name}</div>}
          <BarcodeGraphic value={product.barcode} />
          {settings.labelTemplate !== "name-barcode" && settings.labelTemplate !== "barcode-only" && <div className="barcode-label-price">{formatCurrency(product.price)}</div>}
        </div>)}
      </div>
    </div>
  );
}

function SalesHistoryPage({ sales, settings }: { sales: CompletedSale[]; settings: ShopSettings }) {
  const [search, setSearch] = useState("");
  const [selectedSale, setSelectedSale] = useState<CompletedSale | null>(null);
  const filteredSales = sales.filter((sale) =>
    sale.receiptNumber.toLowerCase().includes(search.trim().toLowerCase()) ||
    sale.paymentMethod.toLowerCase().includes(search.trim().toLowerCase()) ||
    (sale.customerName ?? "").toLowerCase().includes(search.trim().toLowerCase()) ||
    (sale.customerPhone ?? "").includes(search.trim()) ||
    sale.items.some((item) => item.name.toLowerCase().includes(search.trim().toLowerCase()))
  );

  return (
    <div className="sales-history-page">
      <div className="page-heading">
        <div><p className="eyebrow">TRANSACTION RECORDS</p><h1>Sales history</h1><p className="page-subtitle">Find completed bills and reprint customer receipts.</p></div>
        <span className="date-chip">{sales.length} saved bills</span>
      </div>
      <section className="content-card sales-history-card">
        <div className="card-heading"><div><h2>Completed sales</h2><p>Newest transactions appear first.</p></div></div>
        <input className="catalogue-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search receipt number, product or payment..." aria-label="Search sales history" />
        <div className="catalogue-table-wrap">
          <table className="catalogue-table sales-table">
            <thead><tr><th>RECEIPT</th><th>DATE</th><th>CUSTOMER</th><th>ITEMS</th><th>PAYMENT</th><th>TOTAL</th><th>ACTION</th></tr></thead>
            <tbody>
              {filteredSales.map((sale) => (
                <tr key={sale.receiptNumber}>
                  <td><strong>{sale.receiptNumber}</strong></td>
                  <td>{sale.date}</td>
                  <td>{sale.customerName || "Walk-in customer"}</td>
                  <td>{sale.items.reduce((count, item) => count + item.quantity, 0)}</td>
                  <td>{sale.paymentMethod}</td>
                  <td><strong>{formatCurrency(sale.total)}</strong></td>
                  <td><div className="table-actions"><button type="button" onClick={() => setSelectedSale(sale)}>View / Print</button></div></td>
                </tr>
              ))}
              {filteredSales.length === 0 && <tr><td className="catalogue-empty" colSpan={7}>{sales.length === 0 ? "No completed sales yet. Complete a bill in Billing and it will appear here." : "No sales match your search."}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      {selectedSale && (
        <div className="receipt-overlay" role="dialog" aria-modal="true" aria-labelledby="history-receipt-title">
          <div className="receipt-dialog">
            <div className="receipt-actions"><strong id="history-receipt-title">Saved sale</strong><button onClick={() => setSelectedSale(null)} aria-label="Close receipt">×</button></div>
            <div className="receipt-paper">
              <h2>{settings.shopName}</h2><p>SALES RECEIPT</p>
              <div className="receipt-rule" />
              <div className="receipt-meta"><span>Receipt</span><strong>{selectedSale.receiptNumber}</strong></div>
              <div className="receipt-meta"><span>Date</span><strong>{selectedSale.date}</strong></div>
              {selectedSale.customerId && <><div className="receipt-meta"><span>Customer</span><strong>{selectedSale.customerName}</strong></div><div className="receipt-meta"><span>Phone</span><strong>{selectedSale.customerPhone}</strong></div></>}
              <div className="receipt-rule" />
              {selectedSale.items.map((item) => <div className="receipt-line" key={item.id}><span>{item.name} × {item.quantity}</span><strong>{formatCurrency(item.price * item.quantity)}</strong></div>)}
              <div className="receipt-rule" />
              <div className="receipt-line"><span>Subtotal</span><strong>{formatCurrency(selectedSale.subtotal)}</strong></div>
              <div className="receipt-line"><span>Discount</span><strong>-{formatCurrency(selectedSale.discount)}</strong></div>
              <div className="receipt-line"><span>Tax</span><strong>{formatCurrency(selectedSale.tax)}</strong></div>
              <div className="receipt-line receipt-grand-total"><span>TOTAL</span><strong>{formatCurrency(selectedSale.total)}</strong></div>
              <div className="receipt-line"><span>Payment</span><strong>{selectedSale.paymentMethod}</strong></div>
              {selectedSale.paymentMethod === "Cash" && <><div className="receipt-line"><span>Cash received</span><strong>{formatCurrency(selectedSale.amountReceived)}</strong></div><div className="receipt-line"><span>Change</span><strong>{formatCurrency(selectedSale.change)}</strong></div></>}
              <div className="receipt-rule" /><p className="receipt-thanks">Thank you for shopping!</p>
            </div>
            <div className="receipt-footer-actions"><button className="secondary-action" onClick={() => downloadReceipt(selectedSale, settings)}>Download receipt</button><button className="checkout-button" onClick={() => printReceipt(selectedSale, settings)}>Print receipt</button></div><button className="receipt-close-action" onClick={() => setSelectedSale(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}

function ReturnsPage({ sales, returns, settings, onProcess }: { sales: CompletedSale[]; returns: ReturnRecord[]; settings: ShopSettings; onProcess: (record: ReturnRecord) => boolean }) {
  const [receiptNumber, setReceiptNumber] = useState("");
  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [refundMethod, setRefundMethod] = useState("Cash");
  const [reason, setReason] = useState("Customer return");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [lastReturn, setLastReturn] = useState<ReturnRecord | null>(null);
  const selectedSale = sales.find((sale) => sale.receiptNumber === receiptNumber);
  const returnedForSale = returns.filter((record) => record.originalReceipt === receiptNumber);
  const returnedQuantity = (productId: number) => returnedForSale.reduce((sum, record) => sum + record.items.filter((item) => item.productId === productId).reduce((itemSum, item) => itemSum + item.quantity, 0), 0);
  const grossValue = selectedSale?.items.reduce((sum, item) => sum + item.price * item.quantity, 0) ?? 0;
  const refundPerUnit = selectedSale && grossValue > 0 ? selectedSale.total / grossValue : 0;
  const invalidQuantity = selectedSale?.items.some((item) => {
    const raw = quantities[item.id] ?? "0";
    const quantity = Number(raw);
    const remaining = item.quantity - returnedQuantity(item.id);
    return raw.trim() === "" || !Number.isInteger(quantity) || quantity < 0 || quantity > remaining;
  }) ?? false;
  const selectedItems = selectedSale?.items.map((item) => {
    const remaining = item.quantity - returnedQuantity(item.id);
    const quantity = Math.max(0, Number(quantities[item.id] ?? "0") || 0);
    const unitRefund = fromFils(toFils(item.price * refundPerUnit));
    const amount = fromFils(toFils(unitRefund) * quantity);
    return { productId: item.id, productName: item.name, quantity, unitRefund, amount, remaining };
  }).filter((item) => item.quantity > 0) ?? [];
  const refundTotal = fromFils(selectedItems.reduce((sum, item) => sum + toFils(item.amount), 0));

  function submitReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedSale) { setError("Select the original receipt first."); return; }
    if (invalidQuantity) { setError("Return quantities must be whole numbers within the remaining quantity."); return; }
    if (!selectedItems.length) { setError("Enter a return quantity for at least one item."); return; }
    if (!reason.trim()) { setError("Enter a reason for the return."); return; }
    const createdAt = Date.now();
    const record: ReturnRecord = { returnNumber: "RET-" + createdAt, originalReceipt: selectedSale.receiptNumber, date: new Date(createdAt).toLocaleString("en-KW"), createdAt, items: selectedItems.map(({ productId, productName, quantity, unitRefund, amount }) => ({ productId, productName, quantity, unitRefund, amount })), refundTotal, refundMethod, reason: reason.trim() };
    if (!onProcess(record)) { setError("Return could not be processed. Check that the sale and products still exist and that quantities are not already returned."); return; }
    setLastReturn(record); setError(""); setMessage("Return recorded and stock restored."); setQuantities({}); setReason("Customer return");
  }

  return (
    <div className="returns-page">
      <div className="page-heading"><div><p className="eyebrow">AFTER-SALES CONTROL</p><h1>Returns & Refunds</h1><p className="page-subtitle">Return items against a completed receipt, refund the customer and put sellable stock back into inventory.</p></div><span className="date-chip">{returns.length} return records</span></div>
      <div className="return-workspace">
        <section className="content-card return-form-card">
          <div className="card-heading"><div><h2>Process a return</h2><p>Select the original sale and enter quantities to return.</p></div></div>
          <form className="catalogue-form" onSubmit={submitReturn}>
            <label>Original receipt<select value={receiptNumber} onChange={(event) => { setReceiptNumber(event.target.value); setQuantities({}); setError(""); setMessage(""); }} required><option value="">Select a completed sale</option>{sales.map((sale) => <option key={sale.receiptNumber} value={sale.receiptNumber}>{sale.receiptNumber} · {sale.customerName || "Walk-in"} · {formatCurrency(sale.total)}</option>)}</select></label>
            {selectedSale && <div className="return-original-sale"><span>{selectedSale.date}</span><strong>{selectedSale.customerName || "Walk-in customer"}</strong><small>Original total: {formatCurrency(selectedSale.total)} · {selectedSale.paymentMethod}</small></div>}
            {selectedSale && <div className="return-items-list"><div className="return-items-heading"><strong>Items on original bill</strong><span>Return quantity</span></div>{selectedSale.items.map((item) => {
              const remaining = Math.max(0, item.quantity - returnedQuantity(item.id));
              return <div className="return-item-row" key={item.id}><div><strong>{item.name}</strong><small>{item.quantity} sold · {remaining} remaining · {formatCurrency(item.price)} each</small></div><input aria-label={"Return quantity for " + item.name} type="number" min="0" max={remaining} step="1" disabled={remaining === 0} value={quantities[item.id] ?? "0"} onChange={(event) => setQuantities((current) => ({ ...current, [item.id]: event.target.value }))} /></div>;
            })}</div>}
            <div className="return-refund-preview"><span>Refund amount</span><strong>{formatCurrency(refundTotal)}</strong><small>Calculated proportionally from the original bill total, including its discount and tax.</small></div>
            <label>Refund method<select value={refundMethod} onChange={(event) => setRefundMethod(event.target.value)}><option>Cash</option><option>UPI</option><option>Card</option></select></label>
            <label>Reason for return<input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={160} required /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            {message && <p className="form-success" role="status">{message}</p>}
            <button className="checkout-button" type="submit" disabled={!selectedSale || selectedItems.length === 0 || invalidQuantity}>Confirm return & refund</button>
          </form>
        </section>
        <section className="content-card return-history-card">
          <div className="card-heading"><div><h2>Return history</h2><p>Every completed return is recorded.</p></div><span className="progress-label">{returns.length} records</span></div>
          <div className="catalogue-table-wrap"><table className="catalogue-table"><thead><tr><th>RETURN ID</th><th>DATE</th><th>ORIGINAL RECEIPT</th><th>ITEMS</th><th>REFUND</th><th>METHOD</th></tr></thead><tbody>
            {returns.length ? returns.map((record) => <tr key={record.returnNumber}><td><strong>{record.returnNumber}</strong></td><td>{record.date}</td><td>{record.originalReceipt}</td><td>{record.items.reduce((sum, item) => sum + item.quantity, 0)}</td><td><strong>{formatCurrency(record.refundTotal)}</strong></td><td>{record.refundMethod}</td></tr>) : <tr><td colSpan={6} className="catalogue-empty">No returns recorded yet.</td></tr>}
          </tbody></table></div>
        </section>
      </div>
      {lastReturn && <div className="receipt-overlay" role="dialog" aria-modal="true" aria-labelledby="return-confirm-title"><div className="receipt-dialog"><div className="receipt-actions"><strong id="return-confirm-title">Return completed</strong><button onClick={() => setLastReturn(null)} aria-label="Close return confirmation">×</button></div><div className="receipt-paper"><h2>{settings.shopName}</h2><p>RETURN / REFUND RECEIPT</p><div className="receipt-rule" /><div className="receipt-meta"><span>Return ID</span><strong>{lastReturn.returnNumber}</strong></div><div className="receipt-meta"><span>Original sale</span><strong>{lastReturn.originalReceipt}</strong></div><div className="receipt-meta"><span>Date</span><strong>{lastReturn.date}</strong></div><div className="receipt-rule" />{lastReturn.items.map((item) => <div className="receipt-line" key={item.productId}><span>{item.productName} × {item.quantity}</span><strong>{formatCurrency(item.amount)}</strong></div>)}<div className="receipt-rule" /><div className="receipt-line receipt-grand-total"><span>REFUND TOTAL</span><strong>{formatCurrency(lastReturn.refundTotal)}</strong></div><div className="receipt-line"><span>Method</span><strong>{lastReturn.refundMethod}</strong></div><div className="receipt-rule" /><p className="receipt-thanks">Return recorded. Thank you.</p></div><div className="receipt-footer-actions"><button className="secondary-action" onClick={() => setLastReturn(null)}>Close</button><button className="checkout-button" onClick={() => printReturnReceipt(lastReturn, settings)}>Print return receipt</button></div></div></div>}
    </div>
  );
}

function CustomersPage({ customers, sales, onSave, onDelete }: { customers: Customer[]; sales: CompletedSale[]; onSave: (customer: Customer) => void; onDelete: (id: number) => void }) {
  const emptyForm = { name: "", phone: "", email: "" };
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [selectedHistoryCustomer, setSelectedHistoryCustomer] = useState<Customer | null>(null);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const filteredCustomers = customers.filter((customer) =>
    customer.name.toLowerCase().includes(search.trim().toLowerCase()) ||
    customer.phone.includes(search.trim()) ||
    customer.email.toLowerCase().includes(search.trim().toLowerCase())
  );

  function submitCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = form.name.trim();
    const phone = form.phone.trim();
    const email = form.email.trim();
    if (!name || !phone) { setError("Customer name and phone number are required."); setMessage(""); return; }
    if (!/^[+0-9() -]{7,20}$/.test(phone)) { setError("Enter a valid phone number (7–20 digits or phone characters)."); setMessage(""); return; }
    if (customers.some((customer) => customer.phone.replace(/\D/g, "") === phone.replace(/\D/g, "") && customer.id !== editingId)) { setError("A customer with this phone number already exists."); setMessage(""); return; }
    const customer: Customer = { id: editingId ?? Date.now(), name, phone, email, createdAt: editingId ? (customers.find((item) => item.id === editingId)?.createdAt ?? Date.now()) : Date.now() };
    onSave(customer);
    setForm(emptyForm); setEditingId(null); setError(""); setMessage(editingId ? "Customer details updated." : "Customer added successfully.");
  }

  function editCustomer(customer: Customer) {
    setEditingId(customer.id);
    setForm({ name: customer.name, phone: customer.phone, email: customer.email });
    setError(""); setMessage("");
  }

  return (
    <div className="customers-page">
      <div className="page-heading">
        <div><p className="eyebrow">CUSTOMER DIRECTORY</p><h1>Customers</h1><p className="page-subtitle">Save customer contact details and see their purchase history.</p></div>
        <span className="date-chip">{customers.length} customers</span>
      </div>
      <div className="customer-metrics">
        <article className="metric-card"><div className="metric-top"><span>Total customers</span><span className="metric-icon">♙</span></div><strong className="metric-value">{customers.length}</strong><p>Saved customer profiles</p></article>
        <article className="metric-card"><div className="metric-top"><span>Customer sales</span><span className="metric-icon">↗</span></div><strong className="metric-value">{sales.filter((sale) => sale.customerId).length}</strong><p>Transactions linked to customers</p></article>
      </div>
      <div className="customer-management-layout">
        <section className="content-card customer-form-card">
          <div className="card-heading"><div><h2>{editingId ? "Edit customer" : "Add customer"}</h2><p>Name and phone are required.</p></div></div>
          <form className="catalogue-form" onSubmit={submitCustomer}>
            <label>Customer name<input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="e.g. Rahul Kumar" maxLength={80} /></label>
            <label>Phone number<input type="tel" value={form.phone} onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))} placeholder="e.g. 9876543210" maxLength={20} /></label>
            <label>Email address (optional)<input type="email" value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} placeholder="customer@example.com" maxLength={120} /></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            {message && <p className="form-success" role="status">{message}</p>}
            <div className="form-actions"><button className="checkout-button" type="submit">{editingId ? "Save changes" : "Add customer"}</button>{editingId && <button className="secondary-action" type="button" onClick={() => { setEditingId(null); setForm(emptyForm); setError(""); setMessage(""); }}>Cancel</button>}</div>
          </form>
        </section>
        <section className="content-card customer-list-card">
          <div className="card-heading"><div><h2>Customer directory</h2><p>Search customers and review their lifetime purchases.</p></div></div>
          <input className="catalogue-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name, phone or email..." aria-label="Search customers" />
          <div className="catalogue-table-wrap">
            <table className="catalogue-table customer-table">
              <thead><tr><th>CUSTOMER</th><th>PHONE</th><th>ORDERS</th><th>SPENT</th><th>ACTIONS</th></tr></thead>
              <tbody>
                {filteredCustomers.map((customer) => {
                  const customerSales = sales.filter((sale) => sale.customerId === customer.id);
                  const spent = customerSales.reduce((sum, sale) => sum + sale.total, 0);
                  return <tr key={customer.id}>
                    <td><strong>{customer.name}</strong><small>{customer.email || "No email added"}</small></td>
                    <td>{customer.phone}</td><td>{customerSales.length}</td><td><strong>{formatCurrency(spent)}</strong></td>
                    <td><div className="table-actions"><button type="button" onClick={() => editCustomer(customer)}>Edit</button><button type="button" onClick={() => setSelectedHistoryCustomer(customer)}>History</button><button type="button" className="delete-product" onClick={() => { if (window.confirm("Delete " + customer.name + "? Their old sales will remain in history.")) { onDelete(customer.id); if (editingId === customer.id) { setEditingId(null); setForm(emptyForm); } } }}>Delete</button></div></td>
                  </tr>;
                })}
                {filteredCustomers.length === 0 && <tr><td className="catalogue-empty" colSpan={5}>{customers.length === 0 ? "No customers yet. Add a customer using the form." : "No customers match your search."}</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      {selectedHistoryCustomer && (
        <div className="receipt-overlay" role="dialog" aria-modal="true" aria-labelledby="customer-history-title">
          <div className="customer-history-dialog">
            <div className="receipt-actions"><strong id="customer-history-title">Purchase history — {selectedHistoryCustomer.name}</strong><button onClick={() => setSelectedHistoryCustomer(null)} aria-label="Close purchase history">×</button></div>
            <p className="customer-history-contact">{selectedHistoryCustomer.phone}{selectedHistoryCustomer.email ? " · " + selectedHistoryCustomer.email : ""}</p>
            <div className="catalogue-table-wrap">
              <table className="catalogue-table">
                <thead><tr><th>RECEIPT</th><th>DATE</th><th>ITEMS</th><th>TOTAL</th></tr></thead>
                <tbody>
                  {sales.filter((sale) => sale.customerId === selectedHistoryCustomer.id).map((sale) => (
                    <tr key={sale.receiptNumber}><td><strong>{sale.receiptNumber}</strong></td><td>{sale.date}</td><td>{sale.items.reduce((count, item) => count + item.quantity, 0)}</td><td><strong>{formatCurrency(sale.total)}</strong></td></tr>
                  ))}
                  {sales.filter((sale) => sale.customerId === selectedHistoryCustomer.id).length === 0 && <tr><td className="catalogue-empty" colSpan={4}>No purchases recorded for this customer yet.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="customer-history-total"><span>Total spent</span><strong>{formatCurrency(sales.filter((sale) => sale.customerId === selectedHistoryCustomer.id).reduce((sum, sale) => sum + sale.total, 0))}</strong></div>
            <div className="receipt-footer-actions"><button className="secondary-action" onClick={() => setSelectedHistoryCustomer(null)}>Close</button></div>
          </div>
        </div>
      )}
    </div>
  );
}


function ExpensesReportsPage({ sales, returns, expenses, onSaveExpense, onDeleteExpense }: {
  sales: CompletedSale[];
  returns: ReturnRecord[];
  expenses: ExpenseRecord[];
  onSaveExpense: (expense: ExpenseRecord) => void;
  onDeleteExpense: (id: number) => void;
}) {
  const today = new Date();
  const todayString = String(today.getFullYear()) + "-" + String(today.getMonth() + 1).padStart(2, "0") + "-" + String(today.getDate()).padStart(2, "0");
  const monthStart = String(today.getFullYear()) + "-" + String(today.getMonth() + 1).padStart(2, "0") + "-01";
  const emptyForm = { date: todayString, category: "Rent", description: "", amount: "", paymentMethod: "Cash" };
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [startDate, setStartDate] = useState(monthStart);
  const [endDate, setEndDate] = useState(todayString);
  const [expenseSearch, setExpenseSearch] = useState("");

  const validRange = Boolean(startDate && endDate && startDate <= endDate);
  const rangeStart = validRange ? new Date(startDate + "T00:00:00").getTime() : 0;
  const rangeEnd = validRange ? new Date(endDate + "T23:59:59.999").getTime() : 0;
  const rangeSales = validRange ? sales.filter((sale) => sale.createdAt >= rangeStart && sale.createdAt <= rangeEnd) : [];
  const rangeReturns = validRange ? returns.filter((record) => record.createdAt >= rangeStart && record.createdAt <= rangeEnd) : [];
  const rangeExpenses = validRange ? expenses.filter((expense) => {
    const expenseTime = new Date(expense.date + "T12:00:00").getTime();
    return expenseTime >= rangeStart && expenseTime <= rangeEnd;
  }) : [];
  const grossBillSales = fromFils(rangeSales.reduce((sum, sale) => sum + toFils(sale.total), 0));
  const refundTotal = fromFils(rangeReturns.reduce((sum, record) => sum + toFils(record.refundTotal), 0));
  const taxCollected = fromFils(rangeSales.reduce((sum, sale) => sum + toFils(sale.tax), 0));
  const returnedTax = rangeReturns.reduce((sum, record) => {
    const originalSale = sales.find((sale) => sale.receiptNumber === record.originalReceipt);
    if (!originalSale || originalSale.total <= 0) return sum;
    return sum + (originalSale.total > 0 ? Math.round(toFils(record.refundTotal) * toFils(originalSale.tax) / toFils(originalSale.total)) : 0);
  }, 0);
  const returnedTaxAmount = fromFils(returnedTax);
  const netRevenue = fromFils(toFils(grossBillSales) - toFils(refundTotal) - (toFils(taxCollected) - toFils(returnedTaxAmount)));
  const soldCost = fromFils(rangeSales.reduce((sum, sale) => sum + sale.items.reduce((itemSum, item) => itemSum + (Number.isFinite(item.purchasePrice) && item.purchasePrice >= 0 ? toFils(item.purchasePrice) * item.quantity : 0), 0), 0));
  const returnedCost = rangeReturns.reduce((sum, record) => {
    const sale = sales.find((item) => item.receiptNumber === record.originalReceipt);
    if (!sale) return sum;
    return sum + record.items.reduce((itemSum, returned) => {
      const soldItem = sale.items.find((item) => item.id === returned.productId);
      return itemSum + (soldItem && Number.isFinite(soldItem.purchasePrice) ? toFils(soldItem.purchasePrice) * returned.quantity : 0);
    }, 0);
  }, 0);
  const hasMissingCost = rangeSales.some((sale) => sale.items.some((item) => !Number.isFinite(item.purchasePrice) || item.purchasePrice < 0));
  const netCogs = fromFils(toFils(soldCost) - returnedCost);
  const totalExpenses = fromFils(rangeExpenses.reduce((sum, expense) => sum + toFils(expense.amount), 0));
  const grossProfit = fromFils(toFils(netRevenue) - toFils(netCogs));
  const netProfit = fromFils(toFils(grossProfit) - toFils(totalExpenses));
  const filteredExpenses = rangeExpenses.filter((expense) =>
    expense.category.toLowerCase().includes(expenseSearch.trim().toLowerCase()) ||
    expense.description.toLowerCase().includes(expenseSearch.trim().toLowerCase())
  );

  function submitExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(form.amount);
    if (!form.date || !form.category.trim() || !form.description.trim()) {
      setError("Enter the date, category and description.");
      setMessage("");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter an expense amount greater than zero.");
      setMessage("");
      return;
    }
    const expense: ExpenseRecord = {
      id: editingId ?? Date.now(),
      date: form.date,
      createdAt: editingId ? (expenses.find((item) => item.id === editingId)?.createdAt ?? Date.now()) : Date.now(),
      category: form.category,
      description: form.description.trim(),
      amount: fromFils(toFils(amount)),
      paymentMethod: form.paymentMethod
    };
    onSaveExpense(expense);
    setForm(emptyForm);
    setEditingId(null);
    setError("");
    setMessage(editingId ? "Expense updated." : "Expense recorded.");
  }

  function editExpense(expense: ExpenseRecord) {
    setEditingId(expense.id);
    setForm({ date: expense.date, category: expense.category, description: expense.description, amount: String(expense.amount), paymentMethod: expense.paymentMethod });
    setError("");
    setMessage("");
  }

  return (
    <div className="expenses-reports-page">
      <div className="page-heading">
        <div><p className="eyebrow">FINANCIAL CONTROL</p><h1>Expenses & Profit Reports</h1><p className="page-subtitle">Track shop operating costs and understand how much the store actually earns.</p></div>
        <span className="date-chip">{expenses.length} expenses recorded</span>
      </div>
      <section className="content-card report-filter-card">
        <div className="report-filter-heading"><div><h2>Report period</h2><p>All figures below use this date range.</p></div><button type="button" className="secondary-action report-this-month" onClick={() => { setStartDate(monthStart); setEndDate(todayString); }}>This month</button></div>
        <div className="report-date-fields">
          <label>From<input type="date" value={startDate} max={endDate || undefined} onChange={(event) => setStartDate(event.target.value)} /></label>
          <label>To<input type="date" value={endDate} min={startDate || undefined} onChange={(event) => setEndDate(event.target.value)} /></label>
        </div>
        {!validRange && <p className="form-error">Choose a valid date range. The start date must not be after the end date.</p>}
      </section>
      <div className="report-metrics">
        <article className="metric-card"><div className="metric-top"><span>Net sales (before tax)</span><span className="metric-icon">↗</span></div><strong className="metric-value">{formatCurrency(netRevenue)}</strong><p>Sales less refunds and sales tax</p></article>
        <article className="metric-card"><div className="metric-top"><span>Cost of goods sold</span><span className="metric-icon">▤</span></div><strong className="metric-value">{formatCurrency(netCogs)}</strong><p>Product cost less returned stock cost</p></article>
        <article className="metric-card"><div className="metric-top"><span>Gross profit</span><span className="metric-icon">◈</span></div><strong className="metric-value">{hasMissingCost ? "Incomplete" : formatCurrency(grossProfit)}</strong><p>Net sales less cost of goods sold</p></article>
        <article className="metric-card"><div className="metric-top"><span>Net profit</span><span className="metric-icon">د.ك</span></div><strong className="metric-value">{hasMissingCost ? "Incomplete" : formatCurrency(netProfit)}</strong><p>Gross profit less operating expenses</p></article>
      </div>
      {hasMissingCost && <p className="report-warning" role="status">Some sales in this period do not contain a saved purchase price. Profit is marked incomplete until those historical costs are corrected; sales and expense totals are still shown.</p>}
      <div className="report-breakdown-grid">
        <section className="content-card report-breakdown-card">
          <div className="card-heading"><div><h2>Sales breakdown</h2><p>Sales, returns and tax for the selected period.</p></div></div>
          <div className="report-breakdown-row"><span>Completed sales</span><strong>{formatCurrency(grossBillSales)}</strong></div>
          <div className="report-breakdown-row"><span>Refunds issued</span><strong className="report-negative">−{formatCurrency(refundTotal)}</strong></div>
          <div className="report-breakdown-row"><span>Net sales including tax</span><strong>{formatCurrency(grossBillSales - refundTotal)}</strong></div>
          <div className="report-breakdown-row"><span>Net sales tax collected</span><strong>{formatCurrency(taxCollected - returnedTax)}</strong></div>
          <div className="report-breakdown-row report-breakdown-total"><span>Net sales before tax</span><strong>{formatCurrency(netRevenue)}</strong></div>
        </section>
        <section className="content-card report-breakdown-card">
          <div className="card-heading"><div><h2>Profit calculation</h2><p>Operating expenses are deducted after gross profit.</p></div></div>
          <div className="report-breakdown-row"><span>Net sales before tax</span><strong>{formatCurrency(netRevenue)}</strong></div>
          <div className="report-breakdown-row"><span>Net cost of goods sold</span><strong>−{formatCurrency(netCogs)}</strong></div>
          <div className="report-breakdown-row report-breakdown-total"><span>Gross profit</span><strong>{hasMissingCost ? "Incomplete" : formatCurrency(grossProfit)}</strong></div>
          <div className="report-breakdown-row"><span>Operating expenses</span><strong>−{formatCurrency(totalExpenses)}</strong></div>
          <div className="report-breakdown-row report-breakdown-total"><span>Net profit</span><strong>{hasMissingCost ? "Incomplete" : formatCurrency(netProfit)}</strong></div>
        </section>
      </div>
      <div className="expense-management-layout">
        <section className="content-card expense-form-card">
          <div className="card-heading"><div><h2>{editingId ? "Edit expense" : "Add expense"}</h2><p>Record shop running costs.</p></div></div>
          <form className="catalogue-form" onSubmit={submitExpense}>
            <label>Date<input type="date" value={form.date} onChange={(event) => setForm((current) => ({ ...current, date: event.target.value }))} /></label>
            <label>Category<select value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))}><option>Rent</option><option>Electricity</option><option>Salaries</option><option>Transport</option><option>Repairs & Maintenance</option><option>Internet & Phone</option><option>Packaging</option><option>Bank Charges</option><option>Marketing</option><option>Other</option></select></label>
            <label>Description<input value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} placeholder="e.g. December shop rent" maxLength={120} /></label>
            <label>Amount (KWD)<input type="number" min="0.01" step="0.001" value={form.amount} onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))} placeholder="Enter amount" /></label>
            <label>Payment method<select value={form.paymentMethod} onChange={(event) => setForm((current) => ({ ...current, paymentMethod: event.target.value }))}><option>Cash</option><option>UPI</option><option>Card</option><option>Bank transfer</option></select></label>
            {error && <p className="form-error" role="alert">{error}</p>}
            {message && <p className="form-success" role="status">{message}</p>}
            <div className="form-actions"><button className="checkout-button" type="submit">{editingId ? "Save changes" : "Record expense"}</button>{editingId && <button className="secondary-action" type="button" onClick={() => { setEditingId(null); setForm(emptyForm); setError(""); }}>Cancel</button>}</div>
          </form>
        </section>
        <section className="content-card expense-list-card">
          <div className="card-heading"><div><h2>Expense history</h2><p>{rangeExpenses.length} expenses in selected period.</p></div></div>
          <input className="catalogue-search" value={expenseSearch} onChange={(event) => setExpenseSearch(event.target.value)} placeholder="Search category or description..." aria-label="Search expenses" />
          <div className="catalogue-table-wrap"><table className="catalogue-table expense-table"><thead><tr><th>DATE</th><th>EXPENSE</th><th>AMOUNT</th><th>METHOD</th><th>ACTIONS</th></tr></thead><tbody>
            {filteredExpenses.map((expense) => <tr key={expense.id}><td>{expense.date}</td><td><strong>{expense.category}</strong><small>{expense.description}</small></td><td><strong>{formatCurrency(expense.amount)}</strong></td><td>{expense.paymentMethod}</td><td><div className="table-actions"><button type="button" onClick={() => editExpense(expense)}>Edit</button><button type="button" className="delete-product" onClick={() => { if (window.confirm("Delete this expense record?")) { onDeleteExpense(expense.id); if (editingId === expense.id) { setEditingId(null); setForm(emptyForm); } } }}>Delete</button></div></td></tr>)}
            {filteredExpenses.length === 0 && <tr><td className="catalogue-empty" colSpan={5}>No expenses found for this period.</td></tr>}
          </tbody></table></div>
        </section>
      </div>
    </div>
  );
}


function App() {
  const [activePage, setActivePage] = useState<Page>("Dashboard");
  const [products, setProducts] = useState<Product[]>(() => {
    try {
      const saved = localStorage.getItem("retail-pos-products-v1");
      if (saved) {
        const parsed = JSON.parse(saved) as Product[];
        if (Array.isArray(parsed)) return parsed.map((product) => ({ ...product, purchasePrice: Number(product.purchasePrice ?? 0) }));
      }
    } catch { /* Use the demo catalogue if saved data cannot be read. */ }
    return [];
  });
  const [customers, setCustomers] = useState<Customer[]>(() => {
    try {
      const saved = localStorage.getItem("retail-pos-customers-v1");
      if (saved) {
        const parsed = JSON.parse(saved) as Customer[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch { /* Start with an empty customer directory if saved data cannot be read. */ }
    return [];
  });
  const [sales, setSales] = useState<CompletedSale[]>(() => {
    try {
      const saved = localStorage.getItem("retail-pos-sales-v1");
      if (saved) {
        const parsed = JSON.parse(saved) as CompletedSale[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch { /* Start with an empty sales history if saved data cannot be read. */ }
    return [];
  });
  const [returns, setReturns] = useState<ReturnRecord[]>(() => {
    try {
      const saved = localStorage.getItem("retail-pos-returns-v1");
      if (saved) {
        const parsed = JSON.parse(saved) as ReturnRecord[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch { /* Start with an empty return history if saved data cannot be read. */ }
    return [];
  });
  const [expenses, setExpenses] = useState<ExpenseRecord[]>(() => {
    try {
      const saved = localStorage.getItem("retail-pos-expenses-v1");
      if (saved) {
        const parsed = JSON.parse(saved) as ExpenseRecord[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch { /* Start with an empty expense list if saved data cannot be read. */ }
    return [];
  });
  const [stockMovements, setStockMovements] = useState<StockMovement[]>(() => {
    try {
      const saved = localStorage.getItem("retail-pos-movements-v1");
      if (saved) {
        const parsed = JSON.parse(saved) as StockMovement[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch { /* Start with an empty movement log if saved data cannot be read. */ }
    return [];
  });
  const [backupMessage, setBackupMessage] = useState("");
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreMessage, setRestoreMessage] = useState("");
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [shopSettings, setShopSettings] = useState<ShopSettings>(DEFAULT_SETTINGS);
  const [settingsMessage, setSettingsMessage] = useState("");
  const [availablePrinters, setAvailablePrinters] = useState<string[]>([]);
  const [databaseReady, setDatabaseReady] = useState(false);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    if (window.posPrint?.getPrinters) {
      void window.posPrint.getPrinters().then((printers) => {
        if (!cancelled) setAvailablePrinters(printers);
      }).catch(() => {
        if (!cancelled) setAvailablePrinters([]);
      });
    }
    async function connectDatabase() {
      try {
        const sr = await fetch("/api/settings");
        if (sr.ok) { const sj = await sr.json() as { settings?: Partial<ShopSettings> }; const loaded = { ...DEFAULT_SETTINGS, ...(sj.settings ?? {}) }; if (!cancelled) { setShopSettings(loaded); SHOP_CURRENCY=loaded.currencyCode; SHOP_LOCALE=loaded.currencyLocale; ACTIVE_SHOP_NAME=loaded.shopName || "My Shop"; } }
        const response = await fetch("/api/data");
        if (!response.ok) throw new Error("SQLite service is unavailable.");
        const result = await response.json() as {
          initialized: boolean;
          complete: boolean;
          missingDatasets: string[];
          datasets: { products: Product[]; customers: Customer[]; sales: CompletedSale[]; returns: ReturnRecord[]; expenses: ExpenseRecord[]; stockMovements: StockMovement[] }
        };
        if (cancelled) return;
        if (result.initialized) {
          if (!result.complete) {
            throw new Error("The SQLite database has an incomplete dataset list (" + (result.missingDatasets ?? []).join(", ") + "). The POS has stopped startup to protect existing records. Make a backup before attempting recovery.");
          }
          const stored = result.datasets;
          setProducts(stored.products ?? []);
          setCustomers(stored.customers ?? []);
          setSales(stored.sales ?? []);
          setReturns(stored.returns ?? []);
          setExpenses(stored.expenses ?? []);
          setStockMovements(stored.stockMovements ?? []);
        } else {
          // Import the old browser records only when SQLite is completely empty.
          // The server creates a safety snapshot and verifies every dataset count.
          const initialData = { products, customers, sales, returns, expenses, stockMovements };
          const migrationResponse = await fetch("/api/migrate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ datasets: initialData })
          });
          const migrationResult = await migrationResponse.json() as {
            error?: string;
            datasets?: typeof initialData;
            counts?: Record<string, number>;
          };
          if (!migrationResponse.ok || !migrationResult.datasets || !migrationResult.counts) {
            throw new Error(migrationResult.error || "Legacy data could not be migrated safely.");
          }
          for (const key of ["products", "customers", "sales", "returns", "expenses", "stockMovements"] as const) {
            if (migrationResult.counts[key] !== initialData[key].length) {
              throw new Error("Migration verification failed for " + key + ". Do not start sales until the database has been checked.");
            }
          }
          setProducts(migrationResult.datasets.products);
          setCustomers(migrationResult.datasets.customers);
          setSales(migrationResult.datasets.sales);
          setReturns(migrationResult.datasets.returns);
          setExpenses(migrationResult.datasets.expenses);
          setStockMovements(migrationResult.datasets.stockMovements);
        }
        if (!cancelled) setDatabaseReady(true);
      } catch (error) {
        if (!cancelled) setBackupMessage(error instanceof Error ? error.message : "Could not connect to the local database.");
      }
    }
    void connectDatabase();
    return () => { cancelled = true; };
  // Connect once; initial state is used only to import an empty database.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!databaseReady) return;
    const datasets = { products, customers, sales, returns, expenses, stockMovements };
    const timer = window.setTimeout(() => {
      saveQueue.current = saveQueue.current.then(async () => {
        const response = await fetch("/api/data", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ datasets })
        });
        if (!response.ok) throw new Error("SQLite save failed.");
      }).catch((error) => {
        setBackupMessage(error instanceof Error ? error.message : "Could not save POS data.");
      });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [databaseReady, products, customers, sales, returns, expenses, stockMovements]);

  async function saveShopSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try { const response=await fetch("/api/settings",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({settings:shopSettings})}); if(!response.ok) throw new Error("Could not save shop settings."); SHOP_CURRENCY=shopSettings.currencyCode; SHOP_LOCALE=shopSettings.currencyLocale; ACTIVE_SHOP_NAME=shopSettings.shopName.trim() || "My Shop"; setSettingsMessage("Shop settings saved."); } catch(error) { setSettingsMessage(error instanceof Error ? error.message : "Settings could not be saved."); }
  }

  async function downloadDataBackup() {
    try {
      const response = await fetch("/api/backup");
      if (!response.ok) throw new Error("The database backup could not be created.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "SHAN-RETAIL-POS-SQLITE-BACKUP.sqlite";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setBackupMessage("SQLite database backup downloaded successfully.");
    } catch (error) {
      setBackupMessage(error instanceof Error ? error.message : "Backup could not be created.");
    }
  }

  async function restoreDataBackup() {
    if (!restoreFile) {
      setRestoreMessage("Choose a POS SQLite backup file first.");
      return;
    }
    const approved = window.confirm("Restore this backup and replace the POS data currently in use? The application will first create a safety backup of the current database. Continue only if you selected the correct backup.");
    if (!approved) return;

    setRestoreBusy(true);
    setRestoreMessage("");
    try {
      const response = await fetch("/api/restore", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: restoreFile
      });
      const result = await response.json() as { error?: string; counts?: Record<string, number>; safetyBackupPath?: string };
      if (!response.ok || !result.counts) {
        throw new Error(result.error || "Database restore failed.");
      }
      setRestoreMessage("Restore verified. The application is reloading with the restored data.");
      window.location.reload();
    } catch (error) {
      setRestoreMessage(error instanceof Error ? error.message : "Database restore failed.");
    } finally {
      setRestoreBusy(false);
    }
  }
  function saveProduct(product: Product) {
    setProducts((current) => current.some((item) => item.id === product.id)
      ? current.map((item) => item.id === product.id ? product : item)
      : [product, ...current]);
  }
  function deleteProduct(id: number) {
    setProducts((current) => current.filter((product) => product.id !== id));
  }
  function saveExpense(expense: ExpenseRecord) {
    setExpenses((current) => current.some((item) => item.id === expense.id)
      ? current.map((item) => item.id === expense.id ? expense : item)
      : [expense, ...current]);
  }
  function deleteExpense(id: number) {
    setExpenses((current) => current.filter((expense) => expense.id !== id));
  }
  function saveCustomer(customer: Customer) {
    setCustomers((current) => current.some((item) => item.id === customer.id)
      ? current.map((item) => item.id === customer.id ? customer : item)
      : [customer, ...current]);
  }
  function deleteCustomer(id: number) {
    setCustomers((current) => current.filter((customer) => customer.id !== id));
  }
  function applyStockMovement(productId: number, action: string, quantity: number, reason: string): boolean {
    const product = products.find((item) => item.id === productId);
    if (!product) return false;
    const newStock = action === "Stock in" ? product.stock + quantity : action === "Stock out" ? product.stock - quantity : quantity;
    if (!Number.isInteger(newStock) || newStock < 0) return false;
    const change = newStock - product.stock;
    setProducts((current) => current.map((item) => item.id === productId ? { ...item, stock: newStock } : item));
    setStockMovements((current) => [{
      id: Date.now(), productId, productName: product.name, action, change,
      previousStock: product.stock, newStock, reason,
      date: new Date().toLocaleString("en-KW")
    }, ...current]);
    return true;
  }
  function processReturn(record: ReturnRecord): boolean {
    const sale = sales.find((item) => item.receiptNumber === record.originalReceipt);
    if (!sale || !record.items.length || record.items.some((item) => !Number.isInteger(item.quantity) || item.quantity <= 0 || !Number.isFinite(item.amount) || item.amount < 0)) return false;
    for (const returned of record.items) {
      const soldItem = sale.items.find((item) => item.id === returned.productId);
      const product = products.find((item) => item.id === returned.productId);
      const alreadyReturned = returns.filter((entry) => entry.originalReceipt === record.originalReceipt).reduce((sum, entry) => sum + entry.items.filter((item) => item.productId === returned.productId).reduce((total, item) => total + item.quantity, 0), 0);
      if (!soldItem || !product || returned.quantity > soldItem.quantity - alreadyReturned) return false;
    }
    const movements = record.items.map((returned) => {
      const product = products.find((item) => item.id === returned.productId)!;
      return { id: record.createdAt + returned.productId, productId: product.id, productName: product.name, action: "Customer return", change: returned.quantity, previousStock: product.stock, newStock: product.stock + returned.quantity, reason: "Return " + record.returnNumber + " for " + record.originalReceipt, date: record.date };
    });
    setProducts((current) => current.map((product) => {
      const returned = record.items.find((item) => item.productId === product.id);
      return returned ? { ...product, stock: product.stock + returned.quantity } : product;
    }));
    setStockMovements((current) => [...movements, ...current]);
    setReturns((current) => [record, ...current]);
    return true;
  }

  async function completeSale(sale: CompletedSale) {
    const response = await fetch("/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sale })
    });
    const result = await response.json() as { error?: string; datasets?: { products: Product[]; customers: Customer[]; sales: CompletedSale[]; returns: ReturnRecord[]; expenses: ExpenseRecord[]; stockMovements: StockMovement[] } };
    if (!response.ok || !result.datasets) {
      throw new Error(result.error || "Sale could not be saved to the database.");
    }
    setProducts(result.datasets.products);
    setCustomers(result.datasets.customers);
    setSales(result.datasets.sales);
    setReturns(result.datasets.returns);
    setExpenses(result.datasets.expenses);
    setStockMovements(result.datasets.stockMovements);
    return result.datasets;
  }

  const groups = [...new Set(navigation.map((item) => item.group))];

  return (
    <div className={`app-layout ${activePage === "Billing" ? "sales-mode" : ""}`}>
      <aside className="sidebar">
        <a className="brand" href="/" onClick={(event) => { event.preventDefault(); setActivePage("Dashboard"); }}>
          <span className="brand-mark">S</span>
          <span className="brand-copy"><strong>Retail POS</strong><small>STORE MANAGEMENT</small></span>
        </a>

        <div className="store-switcher">
          <span className="store-avatar">{(shopSettings.shopName || "S").slice(0,1).toUpperCase()}</span>
          <span><strong>{shopSettings.shopName || "Set up your shop"}</strong><small>{shopSettings.address || "Store profile"}</small></span>
          <span className="switcher-arrow">⌄</span>
        </div>

        <nav className="navigation" aria-label="Main navigation">
          {groups.map((group) => (
            <div className="nav-group" key={group}>
              <p className="nav-heading">{group}</p>
              {navigation.filter((item) => item.group === group).map((item) => (
                <button
                  className={`nav-link ${activePage === item.label ? "active" : ""}`}
                  key={item.label}
                  onClick={() => setActivePage(item.label)}
                  aria-current={activePage === item.label ? "page" : undefined}
                >
                  <span className="nav-icon" aria-hidden="true">{item.icon}</span>
                  <span>{item.label === "Billing" ? "Sales" : item.label}</span>
                  {item.label === "Billing" && <span className="nav-shortcut">F2</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="user-avatar">SM</div>
          <span className="user-copy"><strong>Store Admin</strong><small>Administrator</small></span>
          <span className="user-menu">•••</span>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><span>Store</span><span className="breadcrumb-divider">/</span><strong>{activePage}</strong></div>
          <div className="topbar-right"><span className="connection-dot" /> Local workspace <span className="topbar-divider" /> <span className="help-mark">?</span></div>
        </header>

        <section className="page-content">
          {activePage === "Billing" ? (
            <BillingPage products={products} customers={customers} settings={shopSettings} onCompleteSale={completeSale} onExit={() => setActivePage("Dashboard")} />
          ) : activePage === "Products" ? (
            <ProductsPage products={products} onSave={saveProduct} onDelete={deleteProduct} />
          ) : activePage === "Inventory" ? (
            <InventoryPage products={products} movements={stockMovements} onApply={applyStockMovement} />
          ) : activePage === "Customers" ? (
            <CustomersPage customers={customers} sales={sales} onSave={saveCustomer} onDelete={deleteCustomer} />
          ) : activePage === "Barcode Labels" ? (
            <BarcodeLabelsPage products={products} settings={shopSettings} />
          ) : activePage === "Sales History" ? (
            <SalesHistoryPage sales={sales} settings={shopSettings} />
          ) : activePage === "Returns & Refunds" ? (
            <ReturnsPage sales={sales} returns={returns} settings={shopSettings} onProcess={processReturn} />
          ) : activePage === "Expenses & Profit Reports" ? (
            <ExpensesReportsPage sales={sales} returns={returns} expenses={expenses} onSaveExpense={saveExpense} onDeleteExpense={deleteExpense} />
          ) : activePage === "Dashboard" ? (
            <>
              <div className="page-heading">
                <div><p className="eyebrow">OVERVIEW</p><h1>Dashboard</h1><p className="page-subtitle">Welcome back. Here is your store workspace.</p></div>
                <span className="date-chip">Today</span>
              </div>

              <div className="metric-grid">
                {[
                  { label: "Today's sales", value: formatCurrency(sales.filter((sale) => new Date(sale.createdAt).toDateString() === new Date().toDateString()).reduce((sum, sale) => sum + sale.total, 0)), note: "Completed sales today", icon: "↗" },
                  { label: "Transactions", value: String(sales.filter((sale) => new Date(sale.createdAt).toDateString() === new Date().toDateString()).length), note: "Completed bills today", icon: "▤" },
                  { label: "Products", value: String(products.length), note: "Products in catalogue", icon: "▧" },
                  { label: "Low stock items", value: String(products.filter((product) => product.stock <= 5).length), note: "At or below 5 units", icon: "!" },
                ].map((metric) => (
                  <article className="metric-card" key={metric.label}>
                    <div className="metric-top"><span>{metric.label}</span><span className="metric-icon">{metric.icon}</span></div>
                    <strong className="metric-value">{metric.value}</strong>
                    <p>{metric.note}</p>
                  </article>
                ))}
              </div>

              <div className="dashboard-grid">
                <section className="content-card setup-card">
                  <div className="card-heading"><div><h2>Set up your store</h2><p>Complete these steps before your first sale.</p></div><span className="progress-label">0 of 4</span></div>
                  <div className="setup-list">
                    {[
                      ["Add your first products", "Create product names, prices, and barcodes.", "Products"],
                      ["Set opening stock", "Enter the quantities currently in your store.", "Inventory"],
                      ["Configure barcode labels", "Set up your label size and printer.", "Barcode Labels"],
                      ["Make your first sale", "Open billing and try the checkout workflow.", "Billing"],
                    ].map(([title, detail, target], index) => (
                      <button className="setup-item" key={title} onClick={() => setActivePage(target as Page)}>
                        <span className="step-number">{index + 1}</span>
                        <span className="setup-copy"><strong>{title}</strong><small>{detail}</small></span>
                        <span className="setup-arrow">›</span>
                      </button>
                    ))}
                  </div>
                </section>

                <section className="content-card quick-card">
                  <div className="card-heading"><div><h2>Quick actions</h2><p>Jump into a store task.</p></div></div>
                  <button className="quick-action" onClick={() => setActivePage("Billing")}><span className="quick-icon billing-icon">＋</span><span><strong>New sale</strong><small>Start a customer checkout</small></span><span className="setup-arrow">›</span></button>
                  <button className="quick-action" onClick={() => setActivePage("Products")}><span className="quick-icon product-icon">▧</span><span><strong>Add product</strong><small>Create a catalogue item</small></span><span className="setup-arrow">›</span></button>
                  <button className="quick-action" onClick={() => setActivePage("Barcode Labels")}><span className="quick-icon label-icon">▥</span><span><strong>Print labels</strong><small>Prepare barcode stickers</small></span><span className="setup-arrow">›</span></button>
                </section>
              </div>
            </>
          ) : activePage === "Settings" ? (
            <>
              <div className="page-heading">
                <div><p className="eyebrow">SYSTEM</p><h1>Settings</h1><p className="page-subtitle">Store configuration and data protection.</p></div>
              </div>
              <form className="content-card" onSubmit={saveShopSettings} style={{maxWidth:900,padding:24,marginBottom:18}}><div className="card-heading"><div><h2>Shop profile</h2><p>Details printed on this shop's receipts.</p></div></div><div className="catalogue-form"><label>Shop name *<input required value={shopSettings.shopName} onChange={e=>setShopSettings({...shopSettings,shopName:e.target.value})}/></label><label>Address<input value={shopSettings.address} onChange={e=>setShopSettings({...shopSettings,address:e.target.value})}/></label><div className="catalogue-two-fields"><label>Phone<input value={shopSettings.phone} onChange={e=>setShopSettings({...shopSettings,phone:e.target.value})}/></label><label>Email<input type="email" value={shopSettings.email} onChange={e=>setShopSettings({...shopSettings,email:e.target.value})}/></label></div><div className="catalogue-two-fields"><label>Tax / VAT number<input value={shopSettings.taxNumber} onChange={e=>setShopSettings({...shopSettings,taxNumber:e.target.value})}/></label><label>Currency<select value={shopSettings.currencyCode} onChange={e=>{const c=e.target.value;setShopSettings({...shopSettings,currencyCode:c,currencyLocale:c==="KWD"?"en-KW":c==="INR"?"en-IN":c==="USD"?"en-US":c==="EUR"?"de-DE":"en-GB"});}}><option value="KWD">KWD</option><option value="INR">INR</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="GBP">GBP</option></select></label></div><div className="card-heading"><div><h2>Receipt & label formats</h2><p>Set paper and sticker dimensions.</p></div></div><div className="catalogue-two-fields"><label>Receipt width<select value={shopSettings.receiptWidth} onChange={e=>setShopSettings({...shopSettings,receiptWidth:Number(e.target.value)})}><option value="58">58 mm</option><option value="80">80 mm</option><option value="210">A4</option></select></label><label>Receipt template<select value={shopSettings.receiptTemplate} onChange={e=>setShopSettings({...shopSettings,receiptTemplate:e.target.value})}><option value="thermal">Thermal</option><option value="compact">Compact</option><option value="invoice">A4 invoice</option></select></label></div><div className="catalogue-two-fields"><label>Label width (mm)<input type="number" min="10" max="210" step="0.01" value={shopSettings.labelWidth} onChange={e=>setShopSettings({...shopSettings,labelWidth:Number(e.target.value)})}/></label><label>Label height (mm)<input type="number" min="10" max="297" step="0.01" value={shopSettings.labelHeight} onChange={e=>setShopSettings({...shopSettings,labelHeight:Number(e.target.value)})}/></label></div><div className="catalogue-two-fields"><label>Label gap (mm)<input type="number" min="0" max="20" step="0.01" value={shopSettings.labelGap} onChange={e=>setShopSettings({...shopSettings,labelGap:Number(e.target.value)})}/></label><label>Label template<select value={shopSettings.labelTemplate} onChange={e=>setShopSettings({...shopSettings,labelTemplate:e.target.value})}><option value="name-barcode-price">Name + barcode + price</option><option value="barcode-price">Barcode + price</option><option value="name-barcode">Name + barcode</option><option value="barcode-only">Barcode only</option></select></label></div><div className="catalogue-two-fields"><label>Receipt printer<select value={shopSettings.receiptPrinter} onChange={e=>setShopSettings({...shopSettings,receiptPrinter:e.target.value})}><option value="">Windows default printer</option>{shopSettings.receiptPrinter && !availablePrinters.includes(shopSettings.receiptPrinter) && <option value={shopSettings.receiptPrinter}>{shopSettings.receiptPrinter} (not detected)</option>}{availablePrinters.map(printer=><option key={printer} value={printer}>{printer}</option>)}</select></label><label>Label printer<select value={shopSettings.labelPrinter} onChange={e=>setShopSettings({...shopSettings,labelPrinter:e.target.value})}><option value="">Windows default printer</option>{shopSettings.labelPrinter && !availablePrinters.includes(shopSettings.labelPrinter) && <option value={shopSettings.labelPrinter}>{shopSettings.labelPrinter} (not detected)</option>}{availablePrinters.map(printer=><option key={printer} value={printer}>{printer}</option>)}</select></label></div><div className="catalogue-two-fields"><label>Receipt copies<input type="number" min="1" max="5" step="1" value={shopSettings.receiptCopies} onChange={e=>setShopSettings({...shopSettings,receiptCopies:Math.max(1,Math.min(5,Number(e.target.value)||1))})}/></label><label>Receipt footer<input value={shopSettings.receiptFooter} onChange={e=>setShopSettings({...shopSettings,receiptFooter:e.target.value})}/></label></div></div><div className="form-actions"><button className="checkout-button" type="submit">Save shop settings</button></div>{settingsMessage&&<p role="status">{settingsMessage}</p>}</form><section className="content-card" style={{ maxWidth: 760, padding: 24 }}>
                <div className="card-heading">
                  <div><h2>Data backup</h2><p>Create a consistent backup of the live SQLite database.</p></div>
                </div>
                <p style={{ color: "var(--muted, #64748b)", lineHeight: 1.6, margin: "18px 0" }}>
                  Your products, customers, sales, returns, expenses and stock movements are stored in the local SQLite database. Download a database backup whenever needed.
                </p>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, margin: "18px 0 22px" }}>
                  {[
                    ["Products", products.length],
                    ["Customers", customers.length],
                    ["Sales", sales.length],
                    ["Returns", returns.length],
                    ["Expenses", expenses.length],
                    ["Stock movements", stockMovements.length],
                  ].map(([label, count]) => (
                    <div key={label} style={{ background: "var(--surface-muted, #f8fafc)", border: "1px solid var(--border, #e2e8f0)", borderRadius: 10, padding: 14 }}>
                      <div style={{ color: "var(--muted, #64748b)", fontSize: 12 }}>{label}</div>
                      <strong style={{ display: "block", fontSize: 22, marginTop: 5 }}>{count}</strong>
                    </div>
                  ))}
                </div>
                <button type="button" onClick={downloadDataBackup} style={{ background: "#172554", color: "#fff", border: 0, borderRadius: 8, padding: "12px 18px", fontWeight: 600, cursor: "pointer" }}>
                  Download database backup
                </button>
                <div style={{ borderTop: "1px solid var(--border, #e2e8f0)", marginTop: 22, paddingTop: 18 }}>
                  <h3 style={{ margin: "0 0 8px" }}>Restore database backup</h3>
                  <p style={{ color: "var(--muted, #64748b)", lineHeight: 1.5, margin: "0 0 12px" }}>
                    Select a backup created by this POS application. The current database is automatically backed up before a restore. Restore replaces the current shop records.
                  </p>
                  <input type="file" accept=".sqlite,.db,application/octet-stream" onChange={(event) => { setRestoreFile(event.target.files?.[0] ?? null); setRestoreMessage(""); }} />
                  <div className="form-actions">
                    <button type="button" disabled={!restoreFile || restoreBusy} onClick={restoreDataBackup} className="checkout-button">
                      {restoreBusy ? "Restoring..." : "Restore selected backup"}
                    </button>
                  </div>
                  {restoreMessage && <p role="status" style={{ marginTop: 10, lineHeight: 1.5 }}>{restoreMessage}</p>}
                </div>
                {backupMessage && <p role="status" style={{ marginTop: 14, lineHeight: 1.5 }}>{backupMessage}</p>}
                <p style={{ color: "var(--muted, #64748b)", fontSize: 12, lineHeight: 1.5, marginTop: 18 }}>
                  Keep backup files on a separate drive or secure cloud storage. Do not delete the live database folder while the POS is running.
                </p>
              </section>
            </>
          ) : (
            <div className="page-heading">
              <div><p className="eyebrow">STORE MANAGEMENT</p><h1>{activePage}</h1><p className="page-subtitle">{pageDescriptions[activePage]}</p></div>
              <span className="coming-soon">Foundation stage</span>
            </div>
          )}
        </section>
        <footer className="main-footer"><span>Shan Tech Solution</span><span>Built for reliable store operations</span></footer>
      </main>
    </div>
  );
}

export default App;
