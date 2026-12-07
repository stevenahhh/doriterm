### Terminal

- Terminals drawn with WebGL use less GPU memory: the drawing surface they share is as large as the terminals on screen
  need instead of always 4096 pixels square, and shrinks again once they need less; each font's glyph atlas grows with
  the glyphs drawn instead of starting at 2048 pixels square; and a terminal in a hidden tab or a pane hidden by a zoom
  frees its canvas until it is shown again, when it appears with its screen as it was.
