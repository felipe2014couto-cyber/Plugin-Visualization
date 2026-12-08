# Persistência de projetos 3D

## Documento servidor

O projeto da Visão 3D é armazenado em `DisplayDocument.vision3dProject`, dentro do campo `pimsVision` do dashboard Grafana já usado pelo Visualization. O endpoint existente `/api/dashboards/db` salva o `pimsVision` completo, preservando o display 2D e suas estruturas tradicionais. O carregamento valida o documento por `deserializeSceneProject`; código-fonte da programação e outros campos declarativos são restaurados como texto/dados e não são executados.

O salvamento do dashboard atual usa `dashboard.version` para concorrência otimista. Se a versão recebida estiver ausente, o plugin consulta a versão atual antes de gravar. Respostas HTTP 409/412 aparecem como conflito e não atualizam o baseline local. O Grafana aplica as permissões do usuário autenticado à leitura e escrita; o cliente não substitui essa autorização. Se o documento mudar enquanto o POST está pendente, o App mantém a cópia enviada como baseline salvo e deixa as mudanças mais recentes marcadas como pendentes.

**Salvar como** grava um novo dashboard na pasta escolhida e atribui novo UID de dashboard, novo ID do documento Display e novo `projectId` 3D. A cópia profunda mantém IDs internos e referências entre cenas e componentes. A verificação de título duplicado ocorre antes da gravação; o endpoint Grafana ainda é a autoridade final para conflitos e permissões.

Compartilhamento público de dashboard com projeto 3D está desabilitado enquanto o painel público não renderizar cenas 3D corretamente.

## Recuperação local

O rascunho local é uma cópia auxiliar, não um substituto do servidor. A chave usa organização e usuário retornados por `/api/org` e `/api/user`, além do UID do dashboard (ou a chave de projeto novo). O envelope guarda versão e fingerprint do projeto servidor que serviu de base. A mudança de versão, por si só, não invalida um rascunho cujo fingerprint ainda corresponde ao servidor; isso evita conflitos falsos causados por atualizações 2D ou confirmações de salvamento. Se o conteúdo 3D da base divergir, o servidor permanece ativo e o rascunho é mantido para exportar, usar explicitamente ou arquivar.

O `projectLoadContextKey` representa uma abertura real de projeto, identidade ou organização. A revisão do dashboard, a confirmação de salvamento e a transição de “Salvar como” não mudam essa chave; portanto, não reinicializam a cena, a câmera nem o histórico. Após uma confirmação, o efeito de persistência regrava a versão e o fingerprint de base sem reabrir o projeto. Se a chave local de destino de “Salvar como” já existir com outro conteúdo, ela é preservada e a versão concorrente fica disponível para recuperação.

Quando um dashboard em cache já está aberto enquanto a leitura do servidor termina, o App compara as alterações locais e remotas com a base em cache. Alterações em seções diferentes são mescladas; alterações sobrepostas mantêm as duas cópias, bloqueiam a gravação direta e oferecem exportação de ambas ou a opção confirmada de usar o servidor. O `Salvar como` continua disponível para criar um dashboard a partir da cópia local. Uma resposta atrasada de outro UID é ignorada.

A câmera só atualiza o projeto depois de uma interação concluída ou após o debounce do movimento da órbita, e diferenças numéricas abaixo de `0.0001` são ignoradas. Diagnósticos e quadros de animação continuam em estado de runtime. A troca de cena cancela prévias, seleção, gizmos, conexões/tubulações temporárias e avisos transitórios; o cálculo de sobreposição já consulta apenas os objetos presentes no motor da cena ativa.

A chave anterior `pims-vision-3d-scene-v1` é lida para migração e nunca removida automaticamente. Como não contém identidade de usuário/dashboard, um rascunho legado divergente em dashboard existente é oferecido como recuperação, sem gerar conflito de versão falso nem sobrescrever o servidor. Rascunhos contextuais divergentes continuam marcados como conflito real e preservados. Edições feitas sobre a versão ativa do servidor durante um conflito continuam sendo enviadas ao documento do App; o rascunho alternativo só deixa de ser conflito após escolha explícita. JSON inválido não é carregado como projeto. Erros de quota ou gravação local são comunicados, e a interface recomenda exportar o trabalho.

## Conteúdo e limites

O `SceneProjectDocument` armazena até 32 cenas, cena ativa, equipamentos e estruturas declarativas de cena, biblioteca de componentes personalizados, versões, definição procedural validada e código-fonte inerte. O limite serializado do projeto é 5 MB; as descrições de cada modelo mantêm seus próprios orçamentos de geometria e de texto. Dados runtime do Three.js, cache, renderer, polling e valores transitórios não são persistidos.

Consulte também [arquitetura](ARCHITECTURE.md), [schema](SCHEMA.md) e [API de modelagem](MODELING_API.md).
