const setupItems = [
  "Project foundation created",
  "TypeScript strict mode enabled",
  "Vite development server configured",
  "POS modules ready to be added",
];

function App() {
  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Retail POS home">
          <span className="brand-mark">P</span>
          <span>Retail POS</span>
        </a>
        <span className="environment-label">Development workspace</span>
      </header>

      <section className="welcome-panel">
        <p className="eyebrow">POINT OF SALE PLATFORM</p>
        <h1>Your retail workspace starts here.</h1>
        <p className="intro">
          A focused foundation for fast checkout, inventory control, and barcode
          label printing.
        </p>
        <div className="status-card">
          <div className="status-heading">
            <span className="status-dot" />
            Foundation ready
          </div>
          <ul>
            {setupItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </section>

      <footer className="footer">
        <span>Retail POS</span>
        <span>Version 0.1.0</span>
      </footer>
    </main>
  );
}

export default App;
