(() => {
  let theme;
  try { theme = localStorage.getItem("redline-theme"); } catch {}
  if (theme !== "dark" && theme !== "light") {
    theme = "light";
  }
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#121212" : "#f8f7f5";
})();
