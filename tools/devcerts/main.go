// Command devcerts writes a dev CA and per-service mTLS certificates.
package main

import (
	"crypto/x509"
	"encoding/pem"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/CemeteryPlaya/senim-platform/pkg/tlsx"
	"github.com/CemeteryPlaya/senim-platform/tools/services"
)

// names — кому выпускается сертификат; список — tools/services.
var names = services.Certs()

const (
	// defaultCAName и defaultValidFor — dev-стенд (npm run v2:certs, без флагов). Стенд на VPS
	// вызывает devcerts с -ca-name senim-stand-ca -days 1825 (deploy/vps, init).
	defaultCAName   = "senim-dev-ca"
	defaultDays     = 365
	defaultValidFor = defaultDays * 24 * time.Hour
	certExt         = ".pem"
	keySuffix       = "-key" + certExt
)

// options — разобранные флаги: каталог, имя нового CA и срок CA и сертификатов.
type options struct {
	out       string
	caName    string
	caNameSet bool // -ca-name задан явно
	validFor  time.Duration
}

func main() {
	o, err := parseArgs(os.Args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, "devcerts:", err)
		fmt.Fprintln(os.Stderr, "usage: devcerts -out <dir> [-ca-name <имя CA>] [-days <дни>]")
		os.Exit(2)
	}
	if err := run(o); err != nil {
		fmt.Fprintln(os.Stderr, "devcerts:", err)
		os.Exit(1)
	}
}

func parseArgs(args []string) (options, error) {
	set := flag.NewFlagSet("devcerts", flag.ContinueOnError)
	out := set.String("out", "", "output directory")
	caName := set.String("ca-name", defaultCAName, "common name of a newly created CA (an existing CA is reused as is)")
	days := set.Int("days", defaultDays, "validity of a new CA and of the certificates, days")
	if err := set.Parse(args); err != nil {
		return options{}, err
	}
	switch {
	case *out == "":
		return options{}, errors.New("-out is required")
	case strings.TrimSpace(*caName) == "":
		return options{}, errors.New("-ca-name must not be empty")
	case *days < 1:
		return options{}, errors.New("-days must be at least 1")
	}
	o := options{out: *out, caName: *caName, validFor: time.Duration(*days) * 24 * time.Hour}
	set.Visit(func(f *flag.Flag) { o.caNameSet = o.caNameSet || f.Name == "ca-name" })
	return o, nil
}

// caNameWarning — предупреждение, если -ca-name задан явно, а у существующего CA другое имя:
// например, init стенда случайно запущен на каталоге с dev-CA. CA переиспользуется как есть.
func caNameWarning(caCert []byte, o options) (string, error) {
	if !o.caNameSet {
		return "", nil
	}
	b, _ := pem.Decode(caCert)
	if b == nil {
		return "", errors.New("ca.pem: no PEM certificate")
	}
	c, err := x509.ParseCertificate(b.Bytes)
	if err != nil {
		return "", fmt.Errorf("ca.pem: %w", err)
	}
	if c.Subject.CommonName == o.caName {
		return "", nil
	}
	return fmt.Sprintf("warning: existing CA %q is reused, -ca-name %q is ignored (remove ca.pem and ca-key.pem to create a new CA)",
		c.Subject.CommonName, o.caName), nil
}

func run(o options) error {
	dir := o.out
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	caCert, caKey, err := loadOrCreateCA(dir, o.caName, o.validFor)
	if err != nil {
		return err
	}
	warn, err := caNameWarning(caCert, o)
	if err != nil {
		return err
	}
	if warn != "" {
		fmt.Fprintln(os.Stderr, "devcerts:", warn)
	}
	for _, name := range names {
		cert, key, err := tlsx.Issue(caCert, caKey, name, []string{name, "localhost"}, o.validFor)
		if err != nil {
			return err
		}
		if err := write(filepath.Join(dir, name+certExt), cert, 0o644); err != nil {
			return err
		}
		// 0644, а не 0600: ключ монтируется в контейнер, где процесс работает под своим uid
		// (65532 distroless, 101 Envoy, 1000 node). Это одноразовые dev-ключи в каталоге из
		// .gitignore; ключ CA остаётся 0600 и в контейнеры не монтируется.
		if err := write(filepath.Join(dir, name+keySuffix), key, 0o644); err != nil {
			return err
		}
	}
	fmt.Printf("devcerts: %d certificates in %s\n", len(names), dir)
	return nil
}

// loadOrCreateCA reuses an existing CA pair and creates one (caName, validFor) only when
// both files are absent.
func loadOrCreateCA(dir, caName string, validFor time.Duration) (cert, key []byte, err error) {
	certPath, keyPath := filepath.Join(dir, "ca"+certExt), filepath.Join(dir, "ca"+keySuffix)
	cert, cerr := os.ReadFile(certPath)
	key, kerr := os.ReadFile(keyPath)
	switch {
	case cerr == nil && kerr == nil:
		return cert, key, nil
	case errors.Is(cerr, fs.ErrNotExist) && errors.Is(kerr, fs.ErrNotExist):
		// neither exists: create below
	case cerr != nil && !errors.Is(cerr, fs.ErrNotExist):
		return nil, nil, cerr
	case kerr != nil && !errors.Is(kerr, fs.ErrNotExist):
		return nil, nil, kerr
	default:
		return nil, nil, fmt.Errorf("incomplete CA in %s: remove both or restore the missing file", dir)
	}
	cert, key, err = tlsx.NewCA(caName, validFor)
	if err != nil {
		return nil, nil, err
	}
	if err := write(certPath, cert, 0o644); err != nil {
		return nil, nil, err
	}
	if err := write(keyPath, key, 0o600); err != nil {
		return nil, nil, err
	}
	return cert, key, nil
}

func write(path string, data []byte, mode os.FileMode) error {
	if err := os.WriteFile(path, data, mode); err != nil {
		return err
	}
	return os.Chmod(path, mode)
}
