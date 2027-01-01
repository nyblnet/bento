Scripts of the reading of a0ebd74cc against 1539bd132. Not for merging.

They expect one folder S with two worktrees, `S/rdnew` (the change) and `S/rdold` (its parent), and these files in `S/rdwork`. Set S in run.mjs and limbo.mjs.

    ROOT=S/rdnew node --no-warnings names2.mjs      # also names, alike, alike2, alike3, board, size, calm; rdold for the parent
    VERS=nnnn PAGES=1 SHOW=1 TALE=1 node --no-warnings limbo.mjs 200830 1     # n: the change, o: the parent, one letter a person
    VERS=oooo PAGES=1 SHOW=1 TALE=1 node --no-warnings limbo.mjs 200783 1

Second reading, 5497f3a93: stale (N1), edge and edge2 (N2), limboclose (N3), hist (N4), half. Run as above with ROOT.

Third reading, ec440d517: letterslater2 (left over), letterslater, limbosnap, limbomix, note.
