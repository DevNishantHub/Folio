package migrations

import "embed"

// Files embeds SQL migration files into the compiled Go binary.
//
//go:embed *.sql
var Files embed.FS
