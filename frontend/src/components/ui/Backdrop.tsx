/** Living background: dot grid, two slow drifting glows (teal, violet) and film grain. Pure CSS; drift stops under prefers-reduced-motion. */
export function Backdrop() {
  return <div className="backdrop" aria-hidden="true">
    <div className="backdrop-glow teal" />
    <div className="backdrop-glow violet" />
    <div className="backdrop-grid" />
    <div className="backdrop-grain" />
  </div>
}
