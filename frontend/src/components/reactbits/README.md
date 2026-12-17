# React Bits components

Copied unchanged from [React Bits](https://github.com/DavidHDev/react-bits) (commit 19594c3, December 2026),
JS + CSS variants. License: MIT + Commons Clause (free to use in this app; not to be resold as a component library).

Used: Aurora (hero background), GradientText (hero heading), ShinyText ("Free to try"), SpotlightCard ("How it works"),
ClickSpark ("Explain repo" button), StarBorder (navbar "Sign in"). All of them respect `prefers-reduced-motion`.

Also used: ContextMeter (daily AI guide meter, loaded lazily), TechText (footer wordmark), GhostFibers (hero
background, replaced Aurora). One local change: ContextMeter gets a `unit` prop (default "tokens") so it can say
"guides"; everything else is upstream as-is.
