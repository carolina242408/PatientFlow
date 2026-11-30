# Camada de Segurança TLS / HTTPS

Este documento descreve a implementação da camada de transporte seguro (TLS/HTTPS) no Patient Flow Intelligence, detalhando a utilização de um **certificado geral partilhado** (Multi-Domain SAN), a configuração dos contentores e a proteção das comunicações internas e externas.

---

## 1. Visão Geral da Arquitetura TLS

| Canal de Comunicação | Protocolo | Origem ➔ Destino | Porta / Endpoint | Estado TLS | Descrição |
| --- | --- | --- | --- | --- | --- |
| **Aplicação Web (UI)** | HTTPS (TLS v1.3) | Browser ➔ Nginx Frontend | `https://localhost:5173` | **Ativo** | Frontend servido sobre HTTPS na porta 5173. |
| **API do Backend** | HTTPS (TLS v1.3) | Frontend (Nginx) ➔ Backend | `https://backend:8443` | **Ativo** | Proxy reverso seguro para a API REST e WebSockets `/ws` do Spring Boot. |
| **Autenticação Web** | HTTPS (TLS v1.3) | Browser ➔ Keycloak | `https://localhost:9080` | **Ativo** | Fluxo OIDC / PKCE, login de utilizadores e renovação de tokens JWT. |
| **Admin & JWKS** | HTTPS (TLS v1.3) | Backend ➔ Keycloak | `https://keycloak:8443` | **Ativo** | Validação de chaves públicas (`JWKS`) e chamadas à Admin REST API. |
| **Previsões e Algoritmos ML** | HTTPS (TLS v1.3) | Backend ➔ Algorithms | `https://algorithms:8000` | **Ativo** | Chamadas REST para predições de camas e cenários de ocupação. |
| **Serviço de Alocação de Camas** | HTTPS (TLS v1.3) | Frontend ➔ Bed Allocation | `https://localhost:8002` | **Ativo** | Endpoints de sugestões de camas servidos com Uvicorn sob TLS. |
| **Base de Dados Principal** | PostgreSQL SSL / TLS | Backend/Keycloak ➔ Postgres | `postgresql:5432?sslmode=require` | **Ativo** | Tráfego cifrado com certificado X.509 e chave montada com permissões 0600. |
| **Fila de Mensagens (AMQPS)** | AMQP sobre TLS (v1.3) | Backend/Algorithms ➔ RabbitMQ | `amqps://rabbitmq:5671` | **Ativo** | Mensagens e pedidos de previsão de alta trafegam cifrados via TLS. |
| **Cache Distribuída** | TCP | Backend ➔ Redis | `redis:6379` | *Rede Docker* | Tráfego não sensível (agregados numéricos com TTL 5s) na rede bridge interna. |

---

## 2. Certificado Geral Único (Multi-Domain SAN)

Para simplificar a gestão e garantir que todos os serviços se autenticam mutuamente sem necessidade de gerir múltiplos certificados e chaves, é utilizado um **único par de chaves e certificado X.509 bivalente** gerado com algoritmo RSA 2048-bit e SHA-256.

### Subject Alternative Names (SAN) Cobertos
O certificado inclui no campo `subjectAltName` todos os nomes de rede necessários:
- `DNS:localhost` (para o browser / anfitrião)
- `DNS:ui` (contentor Frontend Nginx)
- `DNS:backend` (contentor Spring Boot)
- `DNS:keycloak` (contentor Keycloak)
- `DNS:algorithms` (contentor Python / FastAPI)
- `DNS:bed-allocation-service` (contentor Bed Allocation)
- `DNS:data-generator` (contentor do gerador)
- `DNS:postgresql` (contentor da base de dados)
- `DNS:hapi-fhir-server` (contentor FHIR)
- `DNS:rabbitmq` (contentor de mensajeria)
- `DNS:redis` (contentor de cache)
- `IP:127.0.0.1`

Os ficheiros residem em `patient-flow-intelligence/certs/`:
- `localhostCertificate.pem` (Certificado público X.509)
- `localhostKey.pem` (Chave privada RSA)

### Como Gerar o Certificado Geral

#### Em Linux / macOS / Git Bash:
```bash
cd patient-flow-intelligence
mkdir -p certs
cd certs
openssl req -x509 -out localhostCertificate.pem -keyout localhostKey.pem -newkey rsa:2048 -nodes -sha256 -subj '/CN=localhost' -extensions EXT -config <(printf "[dn]\nCN=localhost\n[req]\ndistinguished_name = dn\n[EXT]\nsubjectAltName=DNS:localhost,DNS:ui,DNS:backend,DNS:keycloak,DNS:algorithms,DNS:bed-allocation-service,DNS:data-generator,DNS:postgresql,DNS:hapi-fhir-server,DNS:rabbitmq,DNS:redis,IP:127.0.0.1\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth,clientAuth")
# Assegurar permissão de leitura para contentores com utilizadores non-root (ex: algorithms UID 10001)
chmod 644 localhostCertificate.pem localhostKey.pem
cd ..
chmod 755 certs
```

> ** (Linux / macOS / WSL2):** A chave privada é criada por defeito com permissões `0600`. Como certos serviços correm com utilizador não-root (ex: o serviço `algorithms` corre como UID `10001`), é imperativo executar `chmod 644 certs/*.pem` e `chmod 755 certs/`, caso contrário o Uvicorn falhará com `PermissionError: [Errno 13] Permission denied`. Se os ficheiros tiverem sido gerados com `sudo`, corrija a posse com `sudo chown -R $USER:$USER certs/`.

#### Em Windows (PowerShell):
```powershell
cd patient-flow-intelligence
python -c "import os, datetime, ipaddress; from cryptography import x509; from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID; from cryptography.hazmat.primitives import hashes, serialization; from cryptography.hazmat.primitives.asymmetric import rsa; os.makedirs('certs', exist_ok=True); k = rsa.generate_private_key(65537, 2048); s = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'localhost')]); names=['localhost','ui','backend','keycloak','algorithms','bed-allocation-service','data-generator','postgresql','hapi-fhir-server','rabbitmq','redis']; san=x509.SubjectAlternativeName([x509.DNSName(n) for n in names]+[x509.IPAddress(ipaddress.IPv4Address('127.0.0.1'))]); c = x509.CertificateBuilder().subject_name(s).issuer_name(s).public_key(k.public_key()).serial_number(x509.random_serial_number()).not_valid_before(datetime.datetime.now(datetime.timezone.utc)).not_valid_after(datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=825)).add_extension(san, critical=False).add_extension(x509.KeyUsage(True, False, True, False, False, False, False, False, False), critical=False).add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH, ExtendedKeyUsageOID.CLIENT_AUTH]), critical=False).sign(k, hashes.SHA256()); open('certs/localhostKey.pem', 'wb').write(k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL, serialization.NoEncryption())); open('certs/localhostCertificate.pem', 'wb').write(c.public_bytes(serialization.Encoding.PEM)); print('Certificado Geral criado com sucesso em certs/!')"
```

---

## 3. Configuração dos Serviços

### A. Frontend (Nginx `ui`)
* O Nginx escuta na porta `443 ssl` mapeada para a porta `5173` do host (`https://localhost:5173`).
* Monta `./certs:/etc/nginx/certs:ro`.
* Faz proxy reverso seguro (`proxy_pass https://backend:8443;`) para as rotas `/api/` e `/ws/`.

### B. Backend (Spring Boot `backend`)
* Ativa SSL nativo no Spring Boot na porta `8443`:
  ```yaml
  server:
    port: 8443
    ssl:
      enabled: true
      certificate: /app/certs/localhostCertificate.pem
      certificate-private-key: /app/certs/localhostKey.pem
  ```
* No arranque, o `entrypoint.sh` importa o certificado público para a truststore da JVM (`$JAVA_HOME/lib/security/cacerts`), garantindo que o backend confia no Keycloak e no serviço de Algoritmos.
* O `Healthcheck.java` foi atualizado para verificar o estado da aplicação sobre HTTPS.

### C. Algoritmos e Alocação de Camas (Python / FastAPI)
* Ambos os serviços executam o Uvicorn com os argumentos `--ssl-certfile` e `--ssl-keyfile`.
* Respondem respetivamente em `https://algorithms:8000` e `https://bed-allocation-service:8001` (mapeada para `https://localhost:8002`).

### D. Keycloak
* Executa em modo Quarkus `start` na porta `8443` (mapeada para `https://localhost:9080`).
* O ficheiro de realm `patientflow-realm.json` tem os `redirectUris` e `webOrigins` configurados para `https://localhost:5173/*`.
* Liga-se ao PostgreSQL com SSL forçado (`jdbc:postgresql://postgresql:5432/keycloak?ssl=true&sslmode=require`).

### E. Base de Dados Principal (PostgreSQL / TimescaleDB)
* O PostgreSQL executa com `ssl=on`.
* Para contornar a limitação de permissões em volumes Windows (onde NTFS mapeia ficheiros com permissões abertas `0777`), o contentor copia a chave para `/tmp/server.key` e aplica `chmod 600` internamente antes de iniciar o processo `postgres`.
* Todas as ligações da aplicação (`backend`, `keycloak` e `bed-allocation-service`) utilizam `sslmode=require`, cifrando 100% das consultas SQL em trânsito.

### F. Mensajeria Assíncrona (RabbitMQ AMQPS)
* O RabbitMQ disponibiliza um listener seguro na porta `5671` configurado em `rabbitmq/rabbitmq.conf`.
* O `backend` Spring Boot conecta-se via AMQPS (`port: 5671` e `spring.rabbitmq.ssl.enabled=true`).
* O serviço `algorithms` liga-se via `amqps://rabbitmq:5671` com validação SSL em `prediction_queue.py`.

---

## 4. Confiança no Navegador (Ambiente de Desenvolvimento)

Por se tratar de um certificado autoassinado para desenvolvimento local:
1. Abrir **`https://localhost:9080`** no browser e aceitar a exceção de segurança (*"Avançadas" ➔ "Aceder a localhost"*).
2. Abrir **`https://localhost:5173`** no browser e aceitar a exceção de segurança para o Frontend.
3. Se aceder diretamente ao Bed Allocation Service, aceder uma vez a **`https://localhost:8002/api/v1/health`** e confirmar a exceção.
4. O ecossistema passa a correr 100% sob HTTPS sem avisos adicionais.
