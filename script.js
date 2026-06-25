// script.js - Lógica completa do Conversor NF-e SUFRAMA

document.addEventListener('DOMContentLoaded', () => {
    // --- Elementos do DOM ---
    const fileInput = document.getElementById('fileInput');
    const uploadArea = document.getElementById('uploadArea');
    const fileList = document.getElementById('fileList');
    const logContainer = document.getElementById('logContainer');
    const processBtn = document.getElementById('processBtn');
    const downloadAllBtn = document.getElementById('downloadAllBtn');
    const clearBtn = document.getElementById('clearBtn');
    const suframaInput = document.getElementById('suframaInput');
    const excludeICMSCheck = document.getElementById('excludeICMS');

    // --- Estado do sistema ---
    let uploadedFiles = []; // Array de { file, name, content, status, processedXml? }
    let processedFiles = []; // Array de { name, xmlContent }

    // --- Funções de Log ---
    function addLog(message, type = 'info') {
        const entry = document.createElement('div');
        entry.className = `log-entry ${type}`;
        const timestamp = new Date().toLocaleTimeString();
        entry.textContent = `[${timestamp}] ${message}`;
        logContainer.appendChild(entry);
        logContainer.scrollTop = logContainer.scrollHeight;
    }

    // --- Função para atualizar a lista de arquivos na UI ---
    function renderFileList() {
        fileList.innerHTML = '';
        if (uploadedFiles.length === 0) {
            const li = document.createElement('li');
            li.textContent = 'Nenhum arquivo carregado.';
            li.style.color = '#9aa0a6';
            li.style.justifyContent = 'center';
            li.style.padding = '15px 0';
            fileList.appendChild(li);
            processBtn.disabled = true;
            downloadAllBtn.disabled = true;
            return;
        }

        uploadedFiles.forEach((fileData, index) => {
            const li = document.createElement('li');
            const nameSpan = document.createElement('span');
            nameSpan.className = 'file-name';
            nameSpan.textContent = fileData.file.name;

            const statusSpan = document.createElement('span');
            statusSpan.className = `file-status ${fileData.status || ''}`;
            statusSpan.textContent = fileData.status === 'success' ? '✓ Processado' :
                                      fileData.status === 'error' ? '✗ Erro' : '⏳ Aguardando';

            li.appendChild(nameSpan);
            li.appendChild(statusSpan);
            fileList.appendChild(li);
        });

        const hasReady = uploadedFiles.some(f => f.status === 'success' && f.processedXml);
        processBtn.disabled = false;
        downloadAllBtn.disabled = !hasReady;
    }

    // --- Função para ler e validar arquivo XML ---
    function readFileAsText(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => resolve(e.target.result);
            reader.onerror = (e) => reject(new Error(`Erro ao ler o arquivo ${file.name}: ${e.target.error}`));
            reader.readAsText(file);
        });
    }

    // --- Função para extrair o número da NF-e do XML ---
    function extractNFNumber(xmlString) {
        try {
            const parser = new DOMParser();
            const xmlDoc = parser.parseFromString(xmlString, 'text/xml');
            const nNFElement = xmlDoc.querySelector('nNF');
            if (nNFElement) {
                return nNFElement.textContent;
            }
            // Fallback: tentar pegar do Id da infNFe
            const infNFe = xmlDoc.querySelector('infNFe');
            if (infNFe && infNFe.getAttribute('Id')) {
                const id = infNFe.getAttribute('Id');
                const match = id.match(/NFe\d{44}/);
                if (match) {
                    // Os últimos 9 dígitos antes do dígito verificador são o número da NF
                    const nfeId = match[0];
                    return nfeId.substring(nfeId.length - 9, nfeId.length - 1);
                }
            }
            return 'NF-sem-numero';
        } catch (e) {
            addLog(`Erro ao extrair número da NF: ${e.message}`, 'error');
            return 'NF-erro';
        }
    }

    // --- Função principal de conversão SUFRAMA ---
    function convertToSuframa(xmlString, isuf, excludeICMS = true) {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(xmlString, 'text/xml');

        // Verificar se há erro de parsing
        const parserError = xmlDoc.querySelector('parsererror');
        if (parserError) {
            throw new Error('XML inválido: ' + parserError.textContent);
        }

        // 1. Obter namespace
        const nfeNode = xmlDoc.querySelector('NFe');
        if (!nfeNode) {
            throw new Error('Nó <NFe> não encontrado no XML.');
        }
        const namespace = nfeNode.getAttribute('xmlns') || 'http://www.portalfiscal.inf.br/nfe';

        // 2. Atualizar natureza da operação
        const natOp = xmlDoc.querySelector('natOp');
        if (natOp) {
            natOp.textContent = 'Venda de produção do estabelecimento destinada à ZFM ou ALC';
        }

        // 3. Inserir ISUF no destino
        const destNode = xmlDoc.querySelector('dest');
        if (!destNode) {
            throw new Error('Nó <dest> não encontrado.');
        }
        let isufNode = destNode.querySelector('ISUF');
        if (!isufNode) {
            isufNode = xmlDoc.createElementNS(namespace, 'ISUF');
            destNode.appendChild(isufNode);
        }
        isufNode.textContent = isuf;

        // 4. Processar cada item (det)
        const detNodes = xmlDoc.querySelectorAll('det');
        let totalICMSDeson = 0;
        let totalVProd = 0;
        let totalPIS = 0;
        let totalCOFINS = 0;

        detNodes.forEach(det => {
            // 4a. Atualizar CFOP
            const cfopNode = det.querySelector('CFOP');
            if (cfopNode) {
                const cfop = cfopNode.textContent;
                if (cfop === '6101') cfopNode.textContent = '6109';
                else if (cfop === '5910') cfopNode.textContent = '6910';
                // Outros CFOPs podem ser adicionados aqui se necessário
            }

            // 4b. Processar ICMS
            const icmsNode = det.querySelector('ICMS');
            if (icmsNode) {
                let icms00 = icmsNode.querySelector('ICMS00');
                if (icms00) {
                    // Extrair dados do ICMS00
                    const orig = icms00.querySelector('orig')?.textContent || '0';
                    const vBC = parseFloat(icms00.querySelector('vBC')?.textContent || '0');
                    const pICMS = parseFloat(icms00.querySelector('pICMS')?.textContent || '0');
                    const vICMS = parseFloat(icms00.querySelector('vICMS')?.textContent || '0');

                    // Criar o novo nó ICMS40
                    const icms40 = xmlDoc.createElementNS(namespace, 'ICMS40');
                    const origNode = xmlDoc.createElementNS(namespace, 'orig');
                    origNode.textContent = orig;
                    icms40.appendChild(origNode);

                    const cstNode = xmlDoc.createElementNS(namespace, 'CST');
                    cstNode.textContent = '40';
                    icms40.appendChild(cstNode);

                    const vICMSDesonNode = xmlDoc.createElementNS(namespace, 'vICMSDeson');
                    vICMSDesonNode.textContent = vICMS.toFixed(2);
                    icms40.appendChild(vICMSDesonNode);

                    const motDesICMSNode = xmlDoc.createElementNS(namespace, 'motDesICMS');
                    motDesICMSNode.textContent = '7';
                    icms40.appendChild(motDesICMSNode);

                    const indDeduzDesonNode = xmlDoc.createElementNS(namespace, 'indDeduzDeson');
                    indDeduzDesonNode.textContent = '1';
                    icms40.appendChild(indDeduzDesonNode);

                    // Substituir ICMS00 por ICMS40
                    icmsNode.replaceChild(icms40, icms00);

                    // Acumular ICMS desonerado
                    totalICMSDeson += vICMS;
                } else {
                    // Se não for ICMS00, talvez já seja ICMS40 ou outro. Continuar.
                }
            }

            // 4c. Processar PIS e COFINS (Excluir ICMS da base)
            if (excludeICMS) {
                const prodNode = det.querySelector('prod');
                const vProd = parseFloat(prodNode?.querySelector('vProd')?.textContent || '0');

                const pisNode = det.querySelector('PIS');
                if (pisNode) {
                    const pisAliq = pisNode.querySelector('PISAliq');
                    if (pisAliq) {
                        const pPIS = parseFloat(pisAliq.querySelector('pPIS')?.textContent || '0');
                        // A base correta é vProd - ICMS do item
                        // Precisamos achar o vICMS do item original
                        let vICMSItem = 0;
                        const icmsItemNode = det.querySelector('ICMS ICMS40 vICMSDeson');
                        if (icmsItemNode) {
                            vICMSItem = parseFloat(icmsItemNode.textContent || '0');
                        }
                        const newBC = vProd - vICMSItem;
                        const newPIS = (newBC * pPIS) / 100;

                        const bcNode = pisAliq.querySelector('vBC');
                        const vPISNode = pisAliq.querySelector('vPIS');
                        if (bcNode) bcNode.textContent = newBC.toFixed(2);
                        if (vPISNode) vPISNode.textContent = newPIS.toFixed(2);
                    }
                }

                const cofinsNode = det.querySelector('COFINS');
                if (cofinsNode) {
                    const cofinsAliq = cofinsNode.querySelector('COFINSAliq');
                    if (cofinsAliq) {
                        const pCOFINS = parseFloat(cofinsAliq.querySelector('pCOFINS')?.textContent || '0');
                        let vICMSItem = 0;
                        const icmsItemNode = det.querySelector('ICMS ICMS40 vICMSDeson');
                        if (icmsItemNode) {
                            vICMSItem = parseFloat(icmsItemNode.textContent || '0');
                        }
                        const prodNode = det.querySelector('prod');
                        const vProd = parseFloat(prodNode?.querySelector('vProd')?.textContent || '0');
                        const newBC = vProd - vICMSItem;
                        const newCOFINS = (newBC * pCOFINS) / 100;

                        const bcNode = cofinsAliq.querySelector('vBC');
                        const vCOFINSNode = cofinsAliq.querySelector('vCOFINS');
                        if (bcNode) bcNode.textContent = newBC.toFixed(2);
                        if (vCOFINSNode) vCOFINSNode.textContent = newCOFINS.toFixed(2);
                    }
                }
            }

            // Acumular totais (vProd, PIS, COFINS) para recalcular depois
            const prodNode = det.querySelector('prod');
            const vProd = parseFloat(prodNode?.querySelector('vProd')?.textContent || '0');
            totalVProd += vProd;

            // PIS e COFINS totais (já recalculados ou não)
            const pisNode = det.querySelector('PIS PISAliq');
            if (pisNode) {
                totalPIS += parseFloat(pisNode.querySelector('vPIS')?.textContent || '0');
            }
            const cofinsNode = det.querySelector('COFINS COFINSAliq');
            if (cofinsNode) {
                totalCOFINS += parseFloat(cofinsNode.querySelector('vCOFINS')?.textContent || '0');
            }
        });

        // 5. Atualizar Totalizadores
        const totalNode = xmlDoc.querySelector('total');
        if (totalNode) {
            const icmsTotNode = totalNode.querySelector('ICMSTot');
            if (icmsTotNode) {
                const vBCNode = icmsTotNode.querySelector('vBC');
                if (vBCNode) vBCNode.textContent = '0.00';
                const vICMSNode = icmsTotNode.querySelector('vICMS');
                if (vICMSNode) vICMSNode.textContent = '0.00';
                const vICMSDesonNode = icmsTotNode.querySelector('vICMSDeson');
                if (vICMSDesonNode) vICMSDesonNode.textContent = totalICMSDeson.toFixed(2);
                const vProdNode = icmsTotNode.querySelector('vProd');
                if (vProdNode) vProdNode.textContent = totalVProd.toFixed(2);
                const vPISNode = icmsTotNode.querySelector('vPIS');
                if (vPISNode) vPISNode.textContent = totalPIS.toFixed(2);
                const vCOFINSNode = icmsTotNode.querySelector('vCOFINS');
                if (vCOFINSNode) vCOFINSNode.textContent = totalCOFINS.toFixed(2);
                const vNFNode = icmsTotNode.querySelector('vNF');
                if (vNFNode) vNFNode.textContent = (totalVProd - totalICMSDeson).toFixed(2);
            }
        }

        // 6. Atualizar Fatura
        const fatNode = xmlDoc.querySelector('fat');
        if (fatNode) {
            const vOrigNode = fatNode.querySelector('vOrig');
            const vDescNode = fatNode.querySelector('vDesc');
            const vLiqNode = fatNode.querySelector('vLiq');
            if (vOrigNode) vOrigNode.textContent = totalVProd.toFixed(2);
            if (vDescNode) vDescNode.textContent = totalICMSDeson.toFixed(2);
            if (vLiqNode) vLiqNode.textContent = (totalVProd - totalICMSDeson).toFixed(2);
        }

        // 7. Atualizar Duplicata
        const dupNode = xmlDoc.querySelector('dup');
        if (dupNode) {
            const vDupNode = dupNode.querySelector('vDup');
            if (vDupNode) vDupNode.textContent = (totalVProd - totalICMSDeson).toFixed(2);
        }

        // 8. Atualizar Pagamento
        const pagNode = xmlDoc.querySelector('pag');
        if (pagNode) {
            const detPagNode = pagNode.querySelector('detPag');
            if (detPagNode) {
                const vPagNode = detPagNode.querySelector('vPag');
                if (vPagNode) vPagNode.textContent = totalVProd.toFixed(2);
            }
            let vTrocoNode = pagNode.querySelector('vTroco');
            if (!vTrocoNode) {
                vTrocoNode = xmlDoc.createElementNS(namespace, 'vTroco');
                pagNode.appendChild(vTrocoNode);
            }
            vTrocoNode.textContent = totalICMSDeson.toFixed(2);
        }

        // 9. Atualizar Informações Complementares
        const infAdicNode = xmlDoc.querySelector('infAdic');
        if (infAdicNode) {
            let infCplNode = infAdicNode.querySelector('infCpl');
            if (!infCplNode) {
                infCplNode = xmlDoc.createElementNS(namespace, 'infCpl');
                infAdicNode.appendChild(infCplNode);
            }
            const isufText = isuf || 'NÃO INFORMADO';
            infCplNode.textContent = `*Isenção do ICMS Conforme Art. 84 do Anexo I do RICMS - Decreto 45.49 0/2000. ISENÇÃO DO IPI CONFORME O INCISO III DO ART. 81 DO RIPI - DECRETO 7.212/2010. ICMS: ${totalICMSDeson.toFixed(2)}. ABATIDOS DO VALOR DA OPERAÇÃO - CODIGO SUFRAMA ${isufText}.`;
        }

        // 10. Remover Signature e protNFe
        const signatureNode = xmlDoc.querySelector('Signature');
        if (signatureNode) {
            signatureNode.parentNode.removeChild(signatureNode);
        }
        const protNFeNode = xmlDoc.querySelector('protNFe');
        if (protNFeNode) {
            protNFeNode.parentNode.removeChild(protNFeNode);
        }

        // Serializar o XML modificado
        const serializer = new XMLSerializer();
        let newXmlString = serializer.serializeToString(xmlDoc);
        // Ajustar para ter a declaração XML
        return `<?xml version="1.0" encoding="UTF-8"?>\n${newXmlString}`;
    }

    // --- Função principal para processar todos os arquivos ---
    async function processFiles() {
        const isuf = suframaInput.value.trim();
        if (!isuf) {
            addLog('⚠️ A inscrição SUFRAMA (ISUF) é obrigatória. Preencha o campo.', 'error');
            return;
        }

        // Verificar se há arquivos não processados ou com erro
        const toProcess = uploadedFiles.filter(f => f.status !== 'success');
        if (toProcess.length === 0 && uploadedFiles.some(f => f.status === 'success')) {
            addLog('ℹ️ Todos os arquivos já foram processados.', 'info');
            return;
        }

        if (toProcess.length === 0) {
            addLog('⚠️ Nenhum arquivo pendente para processar.', 'warning');
            return;
        }

        addLog(`🔄 Iniciando processamento de ${toProcess.length} arquivo(s)...`, 'info');
        processedFiles = []; // Limpar processados anteriores

        for (const fileData of toProcess) {
            try {
                addLog(`📄 Processando: ${fileData.file.name}`, 'info');
                const xmlContent = await readFileAsText(fileData.file);
                const processedXml = convertToSuframa(xmlContent, isuf, excludeICMSCheck.checked);
                fileData.status = 'success';
                fileData.processedXml = processedXml;
                const nfNumber = extractNFNumber(processedXml);
                const fileName = `NF-${nfNumber}-SUFRAMA.xml`;
                processedFiles.push({
                    name: fileName,
                    xmlContent: processedXml
                });
                addLog(`✅ Arquivo ${fileData.file.name} processado com sucesso.`, 'success');
            } catch (error) {
                fileData.status = 'error';
                addLog(`❌ Erro ao processar ${fileData.file.name}: ${error.message}`, 'error');
            }
        }

        renderFileList();

        if (processedFiles.length > 0) {
            addLog(`🎉 ${processedFiles.length} arquivo(s) processado(s) e prontos para download.`, 'success');
        } else {
            addLog('⚠️ Nenhum arquivo foi processado com sucesso.', 'warning');
        }
    }

    // --- Função para baixar todos os XMLs em um ZIP ---
    function downloadAllAsZip() {
        if (processedFiles.length === 0) {
            addLog('⚠️ Nenhum arquivo processado para baixar.', 'warning');
            return;
        }

        const zip = new JSZip();
        processedFiles.forEach(file => {
            zip.file(file.name, file.xmlContent);
        });

        zip.generateAsync({ type: 'blob' })
            .then((blob) => {
                const link = document.createElement('a');
                link.href = URL.createObjectURL(blob);
                const now = new Date();
                const timestamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
                link.download = `NFes-SUFRAMA_${timestamp}.zip`;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                URL.revokeObjectURL(link.href);
                addLog(`📦 ZIP com ${processedFiles.length} arquivo(s) baixado com sucesso.`, 'success');
            })
            .catch((error) => {
                addLog(`❌ Erro ao gerar ZIP: ${error.message}`, 'error');
            });
    }

    // --- Função para limpar a lista ---
    function clearAll() {
        uploadedFiles = [];
        processedFiles = [];
        fileInput.value = '';
        renderFileList();
        logContainer.innerHTML = '';
        addLog('🧹 Lista de arquivos e logs limpos.', 'info');
    }

    // --- Event Listeners ---

    // Upload via arrastar e soltar
    uploadArea.addEventListener('dragover', (e) => {
        e.preventDefault();
        uploadArea.classList.add('dragover');
    });

    uploadArea.addEventListener('dragleave', () => {
        uploadArea.classList.remove('dragover');
    });

    uploadArea.addEventListener('drop', (e) => {
        e.preventDefault();
        uploadArea.classList.remove('dragover');
        if (e.dataTransfer.files.length > 0) {
            handleFiles(e.dataTransfer.files);
        }
    });

    uploadArea.addEventListener('click', () => {
        fileInput.click();
    });

    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            handleFiles(e.target.files);
            fileInput.value = ''; // Reset para permitir reupload
        }
    });

    function handleFiles(files) {
        const validFiles = Array.from(files).filter(f => f.name.toLowerCase().endsWith('.xml'));
        if (validFiles.length === 0) {
            addLog('⚠️ Nenhum arquivo XML válido encontrado.', 'warning');
            return;
        }

        validFiles.forEach(file => {
            // Evitar duplicados (pelo nome)
            if (!uploadedFiles.some(f => f.file.name === file.name)) {
                uploadedFiles.push({
                    file: file,
                    name: file.name,
                    status: 'pending',
                    processedXml: null
                });
            }
        });

        addLog(`📂 ${validFiles.length} arquivo(s) carregado(s).`, 'info');
        renderFileList();
    }

    // Botões
    processBtn.addEventListener('click', processFiles);
    downloadAllBtn.addEventListener('click', downloadAllAsZip);
    clearBtn.addEventListener('click', clearAll);

    // Inicializar UI
    renderFileList();
    addLog('🚀 Sistema pronto. Carregue os arquivos XML para começar.', 'info');
});