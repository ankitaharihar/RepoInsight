import GhostFibers from './reactbits/GhostFibers'

// Fewer fibres on phones keeps the page smooth.
const isSmallScreen = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 640px)').matches

/** The purple GhostFibers background used behind the hero on every page. */
export default function HeroFibers() {
  return (
    <div className="landing-aurora" aria-hidden="true">
      <GhostFibers
        glowColor="#8b5cf6"
        secondaryColor="#6d28d9"
        lineColor="#e9d5ff"
        layers={isSmallScreen ? 2 : 3}
        threads={isSmallScreen ? 40 : 72}
        twist={1.2}
        fiberStyle="dots"
        depthOfField={0.85}
        hoverEffect="focus"
        intro
        mouseInteraction
        vignette={0.2}
      />
    </div>
  )
}
