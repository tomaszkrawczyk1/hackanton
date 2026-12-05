package web

import "embed"

// Dist holds the built frontend assets from web/dist.
//
//go:embed all:dist
var Dist embed.FS
