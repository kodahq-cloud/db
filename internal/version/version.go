package version

// CurrentVersion defines the running application version.
// Override at build time with:
//   -ldflags "-X github.com/kodahq-cloud/db/internal/version.CurrentVersion=x.y.z"
var CurrentVersion = "0.1.4"
