// Emissão de NFS-e na API REST do notas.dev (/v1/notas) com Go stdlib (zero dependências).
//
// Recursos demonstrados:
//   - Autenticação Bearer (compatível com chave de teste nmcp_test_ sem certificado A1)
//   - Idempotency-Key obrigatória + retry automático em 503 preservando a MESMA chave
//   - Header opcional X-Empresa-Id para contas multi-CNPJ (nunca no corpo JSON)
//   - Polling para status "pendente" e download direto de DANFSe (PDF) e XML
//
// Uso:
//   NOTAS_API_KEY="nmcp_test_sua_chave" go run examples/go/emitir_nfse.go
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

type emitirNotaRequest struct {
	TomadorDoc    string `json:"tomador_doc"`
	TomadorRazao  string `json:"tomador_razao"`
	Valor         string `json:"valor"`
	Competencia   string `json:"competencia"`
	Discriminacao string `json:"discriminacao"`
}

type notaResumo struct {
	NotaID      int     `json:"nota_id"`
	Status      string  `json:"status"`
	NfseNumero  *string `json:"nfse_numero"`
	ChaveAcesso *string `json:"chave_acesso"`
	Erro        *string `json:"erro"`
}

type respostaNota struct {
	OK    bool       `json:"ok"`
	Nota  notaResumo `json:"nota"`
	Error string     `json:"error"`
	Detail string    `json:"detail"`
}

type cliente struct {
	baseURL   string
	apiKey    string
	empresaID string
	http      *http.Client
}

func (c *cliente) req(metodo, caminho string, corpo any, extras map[string]string) (*http.Response, error) {
	var bodyReader io.Reader
	if corpo != nil {
		b, err := json.Marshal(corpo)
		if err != nil {
			return nil, err
		}
		bodyReader = bytes.NewReader(b)
	}

	req, err := http.NewRequest(metodo, c.baseURL+caminho, bodyReader)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.apiKey)
	req.Header.Set("User-Agent", "notas-dev-examples-go/1.0")
	if corpo != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.empresaID != "" {
		req.Header.Set("X-Empresa-Id", c.empresaID)
	}
	for k, v := range extras {
		req.Header.Set(k, v)
	}
	return c.http.Do(req)
}

func (c *cliente) emitirComRetry(idemKey string, payload emitirNotaRequest) (notaResumo, bool, error) {
	for tentativa := 1; tentativa <= 3; tentativa++ {
		resp, err := c.req(http.MethodPost, "/notas", payload, map[string]string{
			"Idempotency-Key": idemKey,
		})
		if err != nil {
			return notaResumo{}, false, err
		}
		raw, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil {
			return notaResumo{}, false, err
		}

		var dados respostaNota
		_ = json.Unmarshal(raw, &dados)

		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			replayed := resp.Header.Get("idempotency-replayed") == "true"
			return dados.Nota, replayed, nil
		}

		retentavel := resp.StatusCode == http.StatusServiceUnavailable ||
			(resp.StatusCode == http.StatusConflict && dados.Error == "emissao_em_andamento")
		if retentavel && tentativa < 3 {
			fmt.Printf("[retry %d/3] HTTP %d (%s); repetindo com a MESMA Idempotency-Key...\n",
				tentativa, resp.StatusCode, dados.Error)
			time.Sleep(time.Duration(tentativa*2) * time.Second)
			continue
		}

		return notaResumo{}, false, fmt.Errorf("HTTP %d (%s): %s", resp.StatusCode, dados.Error, dados.Detail)
	}
	return notaResumo{}, false, fmt.Errorf("limite de tentativas excedido")
}

func (c *cliente) consultarNota(notaID int) (notaResumo, error) {
	resp, err := c.req(http.MethodGet, fmt.Sprintf("/notas/%d", notaID), nil, nil)
	if err != nil {
		return notaResumo{}, err
	}
	defer resp.Body.Close()

	var dados respostaNota
	if err := json.NewDecoder(resp.Body).Decode(&dados); err != nil {
		return notaResumo{}, err
	}
	if resp.StatusCode >= 400 {
		return notaResumo{}, fmt.Errorf("HTTP %d (%s): %s", resp.StatusCode, dados.Error, dados.Detail)
	}
	return dados.Nota, nil
}

func (c *cliente) baixarArquivo(caminho, destino string) (int, error) {
	resp, err := c.req(http.MethodGet, caminho, nil, nil)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(resp.Body)
		return 0, fmt.Errorf("HTTP %d ao baixar %s: %s", resp.StatusCode, caminho, string(b))
	}
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		return 0, err
	}
	return len(b), os.WriteFile(destino, b, 0o644)
}

func main() {
	apiKey := os.Getenv("NOTAS_API_KEY")
	if apiKey == "" {
		fmt.Fprintln(os.Stderr, "Defina NOTAS_API_KEY (gere uma chave nmcp_test_ grátis em https://notas.dev/app/chaves).")
		os.Exit(1)
	}

	baseURL := strings.TrimRight(os.Getenv("NOTAS_BASE_URL"), "/")
	if baseURL == "" {
		baseURL = "https://notas.dev/v1"
	}
	idemKey := os.Getenv("IDEMPOTENCY_KEY")
	if idemKey == "" {
		idemKey = "pedido-go-1042-2026-12"
	}

	cli := &cliente{
		baseURL:   baseURL,
		apiKey:    apiKey,
		empresaID: os.Getenv("NOTAS_EMPRESA_ID"),
		http:      &http.Client{Timeout: 30 * time.Second},
	}

	nota, replayed, err := cli.emitirComRetry(idemKey, emitirNotaRequest{
		TomadorDoc:    "11222333000181",
		TomadorRazao:  "Acme Digital LTDA",
		Valor:         "150.00", // Em nmcp_test_, ",04" testa o retry de 503 com a mesma chave
		Competencia:   "2026-12",
		Discriminacao: "Desenvolvimento e manutencao de software - Pedido #1042",
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Printf("Emissão recebida: nota_id=%d status=%s replayed=%v\n", nota.NotaID, nota.Status, replayed)

	for i := 1; i <= 15 && nota.Status == "pendente"; i++ {
		fmt.Printf("[polling %d/15] Nota %d pendente; aguardando 5s...\n", i, nota.NotaID)
		time.Sleep(5 * time.Second)
		nota, err = cli.consultarNota(nota.NotaID)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}

	switch nota.Status {
	case "emitida":
		pdfArq := fmt.Sprintf("nfse-%d.pdf", nota.NotaID)
		xmlArq := fmt.Sprintf("nfse-%d.xml", nota.NotaID)
		pdfN, err := cli.baixarArquivo(fmt.Sprintf("/notas/%d/danfse", nota.NotaID), pdfArq)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		xmlN, err := cli.baixarArquivo(fmt.Sprintf("/notas/%d/xml", nota.NotaID), xmlArq)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		fmt.Printf("Documentos salvos: %s (%d bytes) e %s (%d bytes)\n", pdfArq, pdfN, xmlArq, xmlN)
	case "rejeitada":
		motivo := ""
		if nota.Erro != nil {
			motivo = *nota.Erro
		}
		fmt.Fprintf(os.Stderr, "Nota rejeitada (sem cobrança): %s\n", motivo)
		os.Exit(1)
	}
}
