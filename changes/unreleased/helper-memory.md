### Terminal

- Terminals drawn with WebGL use less GPU memory: the drawing surface they share is as large as the terminals on screen
  need instead of always 4096 pixels square, shrinks again once they need less, and goes back to its least size when
  nothing draws; each font's glyph atlas grows with the glyphs drawn instead of starting at 2048 pixels square, and is
  freed once no terminal uses that font; a terminal in a hidden tab or a pane hidden by a zoom frees its canvas until it
  is shown again, when it appears with its screen as it was; and a terminal drawn with WebGL keeps no second canvas of
  its cell colors under the WebGL frame, nor paints its text rows under it while the frame shows them.
- A terminal drawn with WebGL that is shown again from a hidden tab or pane puts its WebGL frame over its own lines again,
  not the whole history above them.

### Workspace

- A scroll area's hidden scrollbar (the sidebar's lists) no longer makes the page draw everything after it into one extra
  layer as large as the window, which held about 50 MB of GPU memory on a high-density display.
- A terminal's scrollbar no longer makes what its pane draws after it go into an extra layer as large as the pane.
