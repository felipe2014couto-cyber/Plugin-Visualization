# Persistência de projetos 3D

## Documento servidor

O projeto da Visão 3D é armazenado em `DisplayDocument.vision3dProject`, dentro do campo `pimsVision` do dashboard Grafana já usado pelo Visualization. O endpoint existente `/api/dashboards/db` salva o `pimsVision` completo, preservando o display 2D e suas estruturas tradicionais. O carregamento valida o documento por `deserializeSceneProject`; código-fonte da programação e outros campos declarativos são restaurados como texto/dados e não são executados.

O salvamento do dashboard atual usa `dashboard.version` para concorrência otimista. Se a versão recebida estiver ausente, o plugin consulta a versão atual antes de gravar. Respostas HTTP 409/412 aparecem como conflito e não atualizam o baseline local. O Grafana aplica as permissões do usuário autenticado à leitura e escrita; o cliente não substitui essa autorização. Se o documento mudar enquanto o POST está pendente, o App mantém a cópia enviada como baseline salvo e deixa as mudanças mais recentes marcadas como pendentes.

**Salvar como** grava um novo dashboard na pasta escolhida e atribui novo UID de dashboard, novo ID do documento Display e novo `projectId` 3D. A cópia profunda mantém IDs internos e referências entre cenas e componentes. A verificação de título duplicado ocorre antes da gravação; o endpoint Grafana ainda é a autoridade final para conflitos e permissões.

Compartilhamento público de dashboard com projeto 3D está desabilitado enquanto o painel público não renderizar cenas 3D corretamente.

## Recuperação local

O rascunho local é uma cópia auxiliar, não um substituto do servidor. A chave usa organização e usuário retornados por `/api/org` e `/api/user`, além do UID do dashboard (ou a chave de projeto novo). O envelope guarda versão e fingerprint do projeto servidor que serviu de base. Se os dois lados divergem e o rascunho não corresponde à base, o servidor permanece ativo e o rascunho é mantido para exportar, usar explicitamente ou arquivar.

A chave anterior `pims-vision-3d-scene-v1` é lida para migração e nunca removida automaticamente. Como não contém identidade de usuário/dashboard, um rascunho legado divergente em dashboard existente é oferecido como recuperação, sem gerar conflito de versão falso nem sobrescrever o servidor. Rascunhos contextuais divergentes continuam marcados como conflito real e preservados. Edições feitas sobre a versão ativa do servidor durante um conflito continuam sendo enviadas ao documento do App; o rascunho alternativo só deixa de ser conflito após escolha explícita. JSON inválido não é carregado como projeto. Erros de quota ou gravação local são comunicados, e a interface recomenda exportar o trabalho.

## Conteúdo e limites

O `SceneProjectDocument` armazena até 32 cenas, cena ativa, equipamentos e estruturas declarativas de cena, biblioteca de componentes personalizados, versões, definição procedural validada e código-fonte inerte. O limite serializado do projeto é 5 MB; as descrições de cada modelo mantêm seus próprios orçamentos de geometria e de texto. Dados runtime do Three.js, cache, renderer, polling e valores transitórios não são persistidos.

Consulte também [arquitetura](ARCHITECTURE.md), [schema](SCHEMA.md) e [API de modelagem](MODELING_API.md).
