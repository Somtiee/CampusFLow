package campusflow

// Deployment configuration: the only place the bootstrap administrator is
// defined.
//
// The committed values are the LOCAL profile, used by gnodev and `gno test`.
// init() refuses to run them on any chain other than allowedChainID, so this
// file cannot accidentally bootstrap an administrator on Onyx.
//
// For Onyx, deploy/prepare-onyx.mjs writes a build copy of the package with
// this file regenerated from deploy/config.onyx.gno.tmpl and the
// CAMPUSFLOW_ONYX_BOOTSTRAP_ADMIN environment variable. The repository never
// holds an Onyx address, mnemonic or private key. See
// docs/GNO_IDENTITY_REGISTRY.md, section "Bootstrap administrator".

const (
	deploymentProfile = "local"

	// gnodev's preloaded "devtest" account (the standard Gno test1 key). Its
	// mnemonic is public, so it must never hold authority on a shared network;
	// allowedChainID enforces that.
	bootstrapAdmin = address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")

	// gnodev and `gno test` both report chain ID "dev".
	allowedChainID = "dev"
)
