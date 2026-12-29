const paths = {
  "user": "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a6 6 0 0 1 6-5h4a6 6 0 0 1 6 5v2",
  "wa": "M4 17a9.5 9.5 0 1 1 3 3l-5 2zM8 8l1-1 2 3-1 1q1 2 3 3l1-1 3 2-1 2Q9 17 8 8",
  "left": "M10 5l-7 7 7 7M3 12h18",
  "check": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M7 12l3 3 7-7",
  "tick": "M5 12l5 5L19 7",
  "calendar": "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4M17 3v4M3 10h18M8 15l3 3 5-5",
  "bell": "M5 11a7 7 0 0 1 14 0q0 5 2 7H3q2-2 2-7M10 21q2 2 4 0M12 2v2",
  "down": "M5 9l7 7 7-7",
  "pin": "M20 10q0 5-8 12Q4 15 4 10a8 8 0 0 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  "clock": "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6l4 2",
  "nav": "M21 3L3 11l8 2 2 8z",
  "map": "M3 5h18M3 12h18M3 19h18",
  "file": "M5 3h10l4 4v14H5zM14 3v5h5M9 12h6M9 16h4",
  "truck": "M2 17V5h13v12H9M15 9h4l3 4v4h-1M4 17H2M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M21 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0"
}
export default function Icon({name}: {name: keyof typeof paths}) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
}
