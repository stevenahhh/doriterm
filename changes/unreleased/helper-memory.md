### Terminal

- Terminals drawn with WebGL use less GPU memory: the drawing surface they share is as large as the terminals on screen
  need instead of always 4096 pixels square, shrinks again once they need less, and goes back to its least size when
  nothing draws; each font's glyph atlas grows with the glyphs drawn instead of starting at 2048 pixels square, and is
  freed once no terminal uses that font; a terminal in a hidden tab or a pane hidden by a zoom frees its canvas until it
  is shown again, when it appears with its screen as it was; and a terminal drawn with WebGL keeps no second canvas of
  its cell colors under the WebGL frame.
