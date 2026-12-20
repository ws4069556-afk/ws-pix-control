# WS PIX CONTROL — protótipo inicial

## O que este projeto entrega
- Servidor Node.js/Express.
- Página pública de pagamento: `/pagar?equip=chafariz-01`.
- Painel administrativo: `/`.
- Integração de cobrança Pix com Mercado Pago.
- Webhook que consulta o pagamento na API antes de criar comando.
- Fila de comandos para ESP32 e confirmação de execução.
- Firmware inicial ESP32 DevKit V1 com consulta a cada 5 segundos.

## Limitações importantes desta versão
1. O QR Code colado no equipamento deve ser um QR de URL permanente apontando para `https://SEU-DOMINIO/pagar?equip=chafariz-01`. A página gera uma cobrança Pix dinâmica individual para cada uso. Não é um QR Pix estático de transferência.
2. O firmware é uma base de bancada, não uma versão certificada para produção. Antes de usar com água/bomba, valide a interface elétrica e o comportamento da placa com o moedeiro original.
3. O código de pulso no exemplo é lógico (GPIO 3,3 V). Não conecte 12 V ao ESP32. Use optoacoplador/transistor ou interface isolada adequada ao tipo de entrada da placa.
4. O ACK após o pulso reduz duplicações, mas falha de energia durante a emissão pode exigir reconciliação manual. Para produção, adicione estados de execução, timeout/retry e auditoria.
5. O login de exemplo usa sessão em memória e cookie Secure; adequado apenas para demonstração HTTPS. Para produção, usar sessão persistente, rate limiting, CSRF, logs, backups, HTTPS e gestão segura de segredos.
6. Configure o Mercado Pago em modo teste primeiro e confirme os requisitos atuais da conta/API antes de receber pagamentos reais.

## Rodar localmente
Requer Node.js 20 ou superior.
1. Extraia o ZIP.
2. No terminal, entre na pasta `ws_pix_control`.
3. Execute `npm install`.
4. Copie `.env.example` para `.env`.
5. Preencha as variáveis. `BASE_URL` precisa ser um endereço HTTPS público para webhooks e acesso remoto.
6. Execute `npm start`.
7. Abra `http://localhost:3000` no computador.

## Publicar em hospedagem
Pode ser Render, Railway ou VPS Node.js:
1. Suba os arquivos para um repositório privado no GitHub.
2. Crie um serviço web Node no provedor.
3. Comando de build: `npm install`.
4. Comando de start: `npm start`.
5. Configure as variáveis do `.env` no painel da hospedagem (não envie `.env` ao GitHub).
6. Configure disco persistente para preservar `ws-pix.sqlite`, ou substitua SQLite por banco gerenciado antes de escalar.
7. Copie a URL HTTPS pública para `BASE_URL` e para `SERVER` no firmware.
8. Cadastre a URL `/api/mercadopago/webhook` nas configurações de notificações da aplicação, se exigido pelo fluxo da conta. O código também envia `notification_url` na criação da cobrança.
9. Faça primeiro um pagamento de teste e confira painel, webhook, fila e ACK.

## Variáveis
Veja `.env.example`. Use senha e DEVICE_SECRET diferentes dos exemplos. Nunca compartilhe Access Token, senha ou DEVICE_SECRET.

## QR permanente
Imprima um QR Code comum contendo:
`https://SEU-DOMINIO/pagar?equip=chafariz-01`
Esse link é fixo. A cada abertura, o servidor solicita ao Mercado Pago uma nova cobrança Pix e apresenta o QR/copia-e-cola correspondente.

## Antes de ligar à placa
Identifique com multímetro/osciloscópio o tipo de entrada do moedeiro (pulso ativo em 12 V, coletor aberto ou contato seco), polaridade, largura mínima e referência. Não conecte o GPIO diretamente. O exemplo não deve ser ligado à placa real até a interface ter sido projetada e testada.
