#!/usr/bin/env ruby
# frozen_string_literal: true

# Emissão de NFS-e na API REST do notas.dev (/v1/notas) com Ruby 3+ (apenas stdlib, zero gems).
#
# Uso:
#   NOTAS_API_KEY="nmcp_test_sua_chave" ruby examples/ruby/emitir_nfse.rb

require 'json'
require 'net/http'
require 'uri'

BASE_URL = (ENV['NOTAS_BASE_URL'] || 'https://notas.dev/v1').sub(%r{/$}, '')
API_KEY = ENV['NOTAS_API_KEY'].to_s
EMPRESA_ID = ENV['NOTAS_EMPRESA_ID'].to_s

if API_KEY.empty?
  warn 'Defina NOTAS_API_KEY (gere uma chave nmcp_test_ grátis em https://notas.dev/app/chaves).'
  exit 1
end

def request(method, path, body: nil, extra_headers: {})
  uri = URI("#{BASE_URL}#{path}")
  http = Net::HTTP.new(uri.host, uri.port)
  http.use_ssl = uri.scheme == 'https'
  http.open_timeout = 10
  http.read_timeout = 30

  klass = { get: Net::HTTP::Get, post: Net::HTTP::Post }.fetch(method)
  req = klass.new(uri)
  req['Authorization'] = "Bearer #{API_KEY}"
  req['User-Agent'] = 'notas-dev-examples-ruby/1.0'
  req['X-Empresa-Id'] = EMPRESA_ID unless EMPRESA_ID.empty?
  extra_headers.each { |k, v| req[k] = v }

  if body
    req['Content-Type'] = 'application/json'
    req.body = JSON.generate(body)
  end

  http.request(req)
end

idempotency_key = ENV['IDEMPOTENCY_KEY'] || 'pedido-rb-1042-2026-12'
payload = {
  tomador_doc: '11222333000181',
  tomador_razao: 'Acme Digital LTDA',
  valor: '150.00', # Em nmcp_test_, ",03" simula pendente e ",01" simula rejeição
  competencia: '2026-12',
  discriminacao: 'Desenvolvimento e manutencao de software - Pedido #1042'
}

resp = request(:post, '/notas', body: payload, extra_headers: { 'Idempotency-Key' => idempotency_key })
dados = JSON.parse(resp.body)

unless resp.is_a?(Net::HTTPSuccess)
  warn "HTTP #{resp.code} (#{dados['error']}): #{dados['detail']}"
  exit 1
end

nota = dados['nota']
replayed = resp['idempotency-replayed'] == 'true'
puts "Emissão recebida: nota_id=#{nota['nota_id']} status=#{nota['status']} replayed=#{replayed}"

15.times do |i|
  break unless nota['status'] == 'pendente'

  puts "[polling #{i + 1}/15] Nota #{nota['nota_id']} pendente; aguardando 5s..."
  sleep 5
  consulta = request(:get, "/notas/#{nota['nota_id']}")
  nota = JSON.parse(consulta.body)['nota']
end

case nota['status']
when 'emitida'
  { 'danfse' => 'pdf', 'xml' => 'xml' }.each do |tipo, ext|
    dl = request(:get, "/notas/#{nota['nota_id']}/#{tipo}")
    raise "HTTP #{dl.code} ao baixar #{tipo}" unless dl.is_a?(Net::HTTPSuccess)

    arquivo = "nfse-#{nota['nota_id']}.#{ext}"
    File.binwrite(arquivo, dl.body)
    puts "Salvo: #{arquivo} (#{dl.body.bytesize} bytes)"
  end
when 'rejeitada'
  warn "Nota rejeitada (sem cobrança): #{nota['erro']}"
  exit 1
end
