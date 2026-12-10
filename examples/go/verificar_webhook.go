// Verificação de assinatura HMAC-SHA256 dos webhooks do notas.dev em Go stdlib (zero dependências).
//
// Self-test local (sem abrir porta):
//   go run examples/go/verificar_webhook.go --self-test
//
// Subir receptor local:
//   WEBHOOK_SECRET="whsec_seu_segredo" PORT=3000 go run examples/go/verificar_webhook.go
package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const toleranciaSegundos = 300

var reAssinatura = regexp.MustCompile(`^t=(\d+),v1=([0-9a-f]+)$`)

func verificarAssinaturaNotasDev(segredo, cabecalho string, corpoCru []byte, agoraUnix int64) bool {
	if segredo == "" || cabecalho == "" {
		return false
	}
	m := reAssinatura.FindStringSubmatch(strings.TrimSpace(cabecalho))
	if m == nil {
		return false
	}
	ts, err := strconv.ParseInt(m[1], 10, 64)
	if err != nil {
		return false
	}
	if math.Abs(float64(agoraUnix-ts)) > toleranciaSegundos {
		return false
	}

	mac := hmac.New(sha256.New, []byte(segredo))
	mac.Write([]byte(m[1]))
	mac.Write([]byte("."))
	mac.Write(corpoCru)
	esperado := hex.EncodeToString(mac.Sum(nil))

	return hmac.Equal([]byte(esperado), []byte(m[2]))
}

func rodarSelfTest() {
	segredo := "whsec_exemplo_go_local"
	agora := time.Now().Unix()
	corpo := []byte(fmt.Sprintf(`{"id":"ent_go00000000000000000000000000000","evento":"nota.autorizada","criado_em":"%s"}`,
		time.Unix(agora, 0).UTC().Format(time.RFC3339)))

	assinar := func(ts int64, payload []byte) string {
		mac := hmac.New(sha256.New, []byte(segredo))
		mac.Write([]byte(strconv.FormatInt(ts, 10)))
		mac.Write([]byte("."))
		mac.Write(payload)
		return fmt.Sprintf("t=%d,v1=%s", ts, hex.EncodeToString(mac.Sum(nil)))
	}

	headerValido := assinar(agora, corpo)
	headerAntigo := assinar(agora-600, corpo)

	if !verificarAssinaturaNotasDev(segredo, headerValido, corpo, agora) ||
		verificarAssinaturaNotasDev(segredo, headerValido, append(append([]byte{}, corpo...), ' '), agora) ||
		verificarAssinaturaNotasDev(segredo, headerAntigo, corpo, agora) ||
		verificarAssinaturaNotasDev("whsec_outro", headerValido, corpo, agora) {
		log.Fatal("Self-test falhou")
	}
	fmt.Println("Self-test Go OK: assinatura válida aceita; corpo alterado, replay > 300s e segredo incorreto rejeitados.")
}

func main() {
	for _, arg := range os.Args[1:] {
		if arg == "--self-test" {
			rodarSelfTest()
			return
		}
	}

	segredo := os.Getenv("WEBHOOK_SECRET")
	if segredo == "" {
		log.Fatal(`Defina WEBHOOK_SECRET="whsec_..." ou rode com --self-test.`)
	}
	porta := os.Getenv("PORT")
	if porta == "" {
		porta = "3000"
	}

	// Em produção, persista os IDs de X-Notas-Entrega no banco ou Redis para deduplicação.
	var mu sync.Mutex
	entregas := make(map[string]struct{})

	http.HandleFunc("/webhooks/notas-dev", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		corpoCru, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err != nil {
			http.Error(w, `{"error":"leitura_falhou"}`, http.StatusBadRequest)
			return
		}

		assinatura := r.Header.Get("X-Notas-Assinatura")
		if !verificarAssinaturaNotasDev(segredo, assinatura, corpoCru, time.Now().Unix()) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"assinatura_invalida"}`))
			return
		}

		entregaID := r.Header.Get("X-Notas-Entrega")
		evento := r.Header.Get("X-Notas-Evento")

		mu.Lock()
		_, duplicada := entregas[entregaID]
		if !duplicada && entregaID != "" {
			entregas[entregaID] = struct{}{}
		}
		mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		if duplicada {
			_, _ = w.Write([]byte(`{"ok":true,"duplicada":true}`))
			return
		}

		var payload map[string]any
		_ = json.Unmarshal(corpoCru, &payload)
		log.Printf("[webhook] evento=%s entrega=%s", evento, entregaID)
		_, _ = w.Write([]byte(`{"ok":true}`))
	})

	addr := "127.0.0.1:" + porta
	log.Printf("Receptor de webhooks notas.dev ouvindo em http://%s/webhooks/notas-dev", addr)
	log.Fatal(http.ListenAndServe(addr, nil))
}
