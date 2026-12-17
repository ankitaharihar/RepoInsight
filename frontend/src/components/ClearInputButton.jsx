// Small "×" inside a search box that empties it in one click.
export default function ClearInputButton({ visible, onClear, label = 'Clear search' }) {
  if (!visible) return null
  return (
    <button
      type="button"
      className="input-clear"
      aria-label={label}
      title={label}
      // Keep focus in the input (mousedown would blur it first).
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClear}
    >
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </button>
  )
}
