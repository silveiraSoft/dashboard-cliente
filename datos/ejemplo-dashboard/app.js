// Dashboard de ejemplo que lee sus datos de archivos locales (como suelen hacerlo los generados por IA).
fetch("data/ventas.json")
  .then((r) => r.json())
  .then((d) => {
    document.getElementById("t").textContent = d.titulo;
    return fetch("./data/detalle.csv");
  })
  .then((r) => r.text())
  .then((csv) => {
    const total = csv.trim().split("\n").slice(1).reduce((a, l) => a + Number(l.split(",")[1]), 0);
    document.getElementById("total").textContent = "Total: " + total;
  })
  .catch((e) => { document.getElementById("t").textContent = "Error: " + e.message; });
