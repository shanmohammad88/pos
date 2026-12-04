import { useState } from "react";

type Page = "Dashboard" | "Billing" | "Products" | "Inventory" | "Barcode Labels" | "Sales History" | "Settings";

const navigation: { label: Page; icon: string; group: string }[] = [
  { label: "Dashboard", icon: "▦", group: "WORKSPACE" },
  { label: "Billing", icon: "▤", group: "WORKSPACE" },
  { label: "Products", icon: "▧", group: "CATALOGUE" },
  { label: "Inventory", icon: "▥", group: "CATALOGUE" },
  { label: "Barcode Labels", icon: "▥", group: "TOOLS" },
  { label: "Sales History", icon: "◷", group: "TOOLS" },
  { label: "Settings", icon: "⚙", group: "SYSTEM" },
];

const pageDescriptions: Record<Exclude<Page, "Dashboard">, string> = {
  Billing: "The checkout workspace will let you scan barcodes, add products, manage the cart, and complete payments.",
  Products: "Create and maintain product names, SKUs, barcodes, prices, tax rates, and categories.",
  Inventory: "Track stock quantities, record stock adjustments, and monitor low-stock products.",
  "Barcode Labels": "Choose a label size, arrange barcode details, and prepare sheets for your label printer.",
  "Sales History": "Review completed sales, payment methods, refunds, and printable receipts.",
  Settings: "Configure your store details, currency, tax rules, receipt layout, and data backups.",
};

function App() {
  const [activePage, setActivePage] = useState<Page>("Dashboard");

  const groups = [...new Set(navigation.map((item) => item.group))];

  return (
    <div className="app-layout">
      <aside className="sidebar">
        <a className="brand" href="/" onClick={(event) => { event.preventDefault(); setActivePage("Dashboard"); }}>
          <span className="brand-mark">S</span>
          <span className="brand-copy"><strong>Retail POS</strong><small>STORE MANAGEMENT</small></span>
        </a>

        <div className="store-switcher">
          <span className="store-avatar">S</span>
          <span><strong>My Store</strong><small>Default location</small></span>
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
                  <span>{item.label}</span>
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
          {activePage === "Dashboard" ? (
            <>
              <div className="page-heading">
                <div><p className="eyebrow">OVERVIEW</p><h1>Dashboard</h1><p className="page-subtitle">Welcome back. Here is your store workspace.</p></div>
                <span className="date-chip">Today</span>
              </div>

              <div className="metric-grid">
                {[
                  { label: "Today's sales", value: "—", note: "Available after billing is connected", icon: "↗" },
                  { label: "Transactions", value: "—", note: "No sales data yet", icon: "▤" },
                  { label: "Products", value: "—", note: "Product catalogue not set up", icon: "▧" },
                  { label: "Low stock items", value: "—", note: "Inventory tracking not set up", icon: "!" },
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
          ) : (
            <div className="page-heading">
              <div><p className="eyebrow">STORE MANAGEMENT</p><h1>{activePage}</h1><p className="page-subtitle">{pageDescriptions[activePage]}</p></div>
              <span className="coming-soon">Foundation stage</span>
            </div>
          )}
        </section>
        <footer className="main-footer"><span>Retail POS <span className="footer-version">v0.1.0</span></span><span>Built for reliable store operations</span></footer>
      </main>
    </div>
  );
}

export default App;
