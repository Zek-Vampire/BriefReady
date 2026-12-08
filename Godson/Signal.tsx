import React from "react";
export function Signal() {
  const paths = Array.from({ length: 30 }, (_, i) => {
    const points = Array.from({ length: 151 }, (_, j) => {
      const x = j * 3,
        envelope = Math.exp(-((x - 232) ** 2) / 5400);
      const y =
        87 +
        (i - 15) * 2.1 +
        Math.sin(x / 41 + i * 0.115) * envelope * 70 +
        Math.cos(x / 62 + i * 0.08) * 13;
      return (j ? "L" : "M") + x + "," + y.toFixed(2);
    });
    return (
      <path
        key={i}
        d={points.join(" ")}
        stroke="url(#wave)"
        fill="none"
        strokeWidth="1.25"
      />
    );
  });
  return (
    <svg
      className="signal"
      viewBox="0 0 450 176"
      role="img"
      aria-label="A bundle of signal lines converges into a clearer pattern"
    >
      <defs>
        <linearGradient id="wave">
          <stop stopColor="#7967fc" />
          <stop offset=".42" stopColor="#d2c3ff" />
          <stop offset=".71" stopColor="#a491ff" />
          <stop offset="1" stopColor="#8af5da" />
        </linearGradient>
      </defs>
      <g className="wave">{paths}</g>
    </svg>
  );
}
