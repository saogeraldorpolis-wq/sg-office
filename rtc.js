/* =========================================================
 * SG Office Mobile — Calculadora RTC (CBS/IBS/IS, LC 214/2025)
 * Fala com a API oficial da Receita Federal via proxy:
 *   <SUPABASE_URL>/functions/v1/rtc-proxy/* ->
 *   piloto-cbs.tributos.gov.br/.../api/calculadora/*
 * Tabelas NCM/cClassTrib: rtc_dados/*.json (repo legislacao-tributaria)
 * ========================================================= */
'use strict';

const RTC = {
    API: (window.SGO_CFG?.SUPABASE_URL || '').replace(/\/$/, '') + '/functions/v1/rtc-proxy/',
    on: false, ufs: [], csts: [], seq: 0,
    DBV: null, DBNCM: null, DBCC: null,
    _booted: false,

    async api(path, opts) {
        const r = await fetch(RTC.API + path, opts);
        if (!r.ok) {
            const t = await r.text().catch(() => '');
            let msg = t; try { msg = JSON.parse(t); } catch (e) {}
            const erro = new Error(typeof msg === 'string' ? msg.slice(0, 300)
                : (msg.detail || msg.erro || msg.title || 'erro ' + r.status));
            erro.status = r.status;
            throw erro;
        }
        return r.json();
    },

    /* ---------------- render ---------------- */
    render() {
        setTimeout(() => RTC.mount(), 0);
        return `
        <div class="rtc-status ${RTC.on ? 'on' : ''}" id="rtc-status">
            <span class="dot-status ${RTC.on ? 'on' : 'off'}"></span>
            <span id="rtc-status-txt">${RTC.on ? 'motor Receita online' : 'verificando motor…'}</span>
        </div>
        <div class="card">
            <div class="card-head"><h3><i class="fa-solid fa-file-invoice"></i> Operação</h3></div>
            <div class="rtc-grid">
                <label class="rtc-f"><span>Data do fato gerador</span>
                    <input type="date" id="rtc-data"></label>
                <label class="rtc-f"><span>UF</span><select id="rtc-uf"></select></label>
                <label class="rtc-f"><span>Município</span><select id="rtc-mun"></select></label>
            </div>
            <div class="rtc-aliq" id="rtc-aliq"></div>
        </div>
        <div id="rtc-itens"></div>
        <div class="rtc-acoes">
            <button class="rtc-btn ghost" onclick="RTC.addItem()"><i class="fa-solid fa-plus"></i> Item</button>
            <button class="rtc-btn prim" id="rtc-calc" onclick="RTC.calcular()">Calcular tributos</button>
            <button class="rtc-btn ghost" onclick="RTC.limpar()">Limpar</button>
        </div>
        <div id="rtc-res"></div>
        <p class="rtc-rodape">Motor oficial da Receita Federal (LC 214/2025) · em 2026 valem as alíquotas de referência (CBS 0,9% · IBS 0,1%).</p>`;
    },

    async mount() {
        const d = $('#rtc-data');
        if (d && !d.value) d.value = new Date().toISOString().slice(0, 10);
        RTC.ping();
    },

    async ping() {
        const st = $('#rtc-status'), txt = $('#rtc-status-txt');
        try {
            await RTC.api('dados-abertos/versao');
            RTC.on = true;
            if (st) { st.classList.add('on'); txt.textContent = 'motor Receita online'; }
            if (!RTC._booted) { RTC._booted = true; await RTC.bootstrap(); }
        } catch (e) {
            RTC.on = false;
            if (st) { st.classList.remove('on'); txt.textContent = 'motor offline — verifique a conexão'; }
        }
    },

    async bootstrap() {
        if (!$('#rtc-data')) return;                       // usuário já saiu da aba
        const [ufs, csts] = await Promise.all([
            RTC.api('dados-abertos/ufs'),
            RTC.api(`dados-abertos/situacoes-tributarias/cbs-ibs?data=${$('#rtc-data').value}`)]);
        if (!$('#rtc-uf')) return;
        RTC.ufs = ufs; RTC.csts = csts;
        $('#rtc-uf').innerHTML = ufs.map(u =>
            `<option value="${u.sigla}" data-cod="${u.codigo}">${u.sigla} — ${u.nome}</option>`).join('');
        $('#rtc-uf').value = 'RS';
        $('#rtc-uf').onchange = RTC.carregaMunicipios;
        $('#rtc-data').onchange = async () => {
            RTC.csts = await RTC.api(`dados-abertos/situacoes-tributarias/cbs-ibs?data=${$('#rtc-data').value}`);
            $('#rtc-itens').innerHTML = ''; RTC.seq = 0; RTC.addItem();
            RTC.carregaAliquotas();
        };
        RTC.loadDados();
        await RTC.carregaMunicipios();
        RTC.addItem();
    },

    async carregaMunicipios() {
        if (!$('#rtc-uf')) return;
        const lista = await RTC.api(`dados-abertos/ufs/municipios?siglaUf=${$('#rtc-uf').value}`);
        if (!$('#rtc-mun')) return;
        $('#rtc-mun').innerHTML = lista.map(m => `<option value="${m.codigo}">${m.nome}</option>`).join('');
        if (lista.find(m => m.codigo === 4314902)) $('#rtc-mun').value = 4314902;
        $('#rtc-mun').onchange = RTC.carregaAliquotas;
        await RTC.carregaAliquotas();
    },

    async carregaAliquotas() {
        if (!$('#rtc-data') || !$('#rtc-uf')) return;
        const d = $('#rtc-data').value, ano = +d.slice(0, 4);
        const codUf = $('#rtc-uf').selectedOptions[0]?.dataset.cod || 43;
        const codMun = $('#rtc-mun').value || 4314902;
        const el = $('#rtc-aliq');
        if (ano >= 2027) {
            el.innerHTML = `<div class="rtc-aviso">2027+: informe as alíquotas (resultado simulado)</div>
                <div class="rtc-grid3">
                    <label class="rtc-f"><span>CBS %</span><input type="number" step="0.01" id="rtc-aCbs" value="8.80"></label>
                    <label class="rtc-f"><span>IBS UF %</span><input type="number" step="0.01" id="rtc-aUf" value="17.70"></label>
                    <label class="rtc-f"><span>IBS Mun %</span><input type="number" step="0.01" id="rtc-aMun" value="8.80"></label>
                </div>`;
            return;
        }
        try {
            const [u, f, m] = await Promise.all([
                RTC.api(`dados-abertos/aliquota-uniao?data=${d}`),
                RTC.api(`dados-abertos/aliquota-uf?codigoUf=${codUf}&data=${d}`),
                RTC.api(`dados-abertos/aliquota-municipio?codigoMunicipio=${codMun}&data=${d}`)]);
            el.innerHTML = `<div class="rtc-aliq-linha">
                <span>CBS <b>${u.aliquotaReferencia}%</b></span>
                <span>IBS UF <b>${f.aliquotaReferencia}%</b></span>
                <span>IBS Mun <b>${m.aliquotaReferencia}%</b></span>
                <span class="rtc-mut">referência ${d}</span></div>`;
        } catch (e) { el.innerHTML = `<div class="rtc-aviso">alíquotas indisponíveis p/ ${d}</div>`; }
    },

    /* ---------------- tabelas locais ---------------- */
    async loadDados() {
        if (RTC.DBV) return;
        try {
            [RTC.DBV, RTC.DBNCM, RTC.DBCC] = await Promise.all([
                fetch('rtc_dados/vinculos.json').then(r => r.json()),
                fetch('rtc_dados/ncm.json').then(r => r.json()),
                fetch('rtc_dados/cclasstrib.json').then(r => r.json())]);
        } catch (e) { RTC.DBV = {}; RTC.DBNCM = {}; RTC.DBCC = {}; }
    },

    mascara(input, tipo) {
        const d = input.value.replace(/\D/g, '').slice(0, tipo === 'nbs' ? 9 : 8);
        input.value = tipo === 'nbs'
            ? d.replace(/(\d)(\d{4})?(\d{2})?(\d{2})?/,
                (_, a, b, c, e) => a + (b ? '.' + b : '') + (c ? '.' + c : '') + (e ? '.' + e : ''))
            : d.replace(/(\d{4})(\d{2})?(\d{2})?/,
                (_, a, b, c) => a + (b ? '.' + b : '') + (c ? '.' + c : ''));
    },

    /* ---------------- itens ---------------- */
    addItem() {
        RTC.seq++;
        const n = RTC.seq;
        const div = document.createElement('div');
        div.className = 'card rtc-item';
        div.dataset.seq = n;
        div.innerHTML = `
            <div class="rtc-item-head">
                <b>Item ${n}</b>
                <button class="rtc-del" onclick="this.closest('.rtc-item').remove()"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="chips">
                <button class="chip on" data-tipo="ncm" onclick="RTC.tipo(this)">Produto (NCM)</button>
                <button class="chip" data-tipo="nbs" onclick="RTC.tipo(this)">Serviço (NBS)</button>
            </div>
            <input class="rtc-in rtc-cod" placeholder="2203.00.00" inputmode="numeric" maxlength="12">
            <div class="rtc-hint"></div>
            <select class="rtc-in rtc-cst"></select>
            <select class="rtc-in rtc-cc"></select>
            <div class="rtc-grid3">
                <label class="rtc-f"><span>Base R$</span><input class="rtc-bc" type="number" step="0.01" min="0" value="1000"></label>
                <label class="rtc-f"><span>Qtd</span><input class="rtc-qtd" type="number" step="0.001" min="0" value="1"></label>
                <label class="rtc-f"><span>Unid.</span><input class="rtc-un" value="UN" maxlength="6"></label>
            </div>
            <details class="rtc-is"><summary><i class="fa-solid fa-bolt"></i> Imposto Seletivo (opcional)</summary>
                <div class="rtc-grid3" style="margin-top:8px">
                    <label class="rtc-f"><span>Base IS</span><input class="rtc-is-bc" type="number" step="0.01"></label>
                    <label class="rtc-f"><span>Alíq. %</span><input class="rtc-is-alq" type="number" step="0.01"></label>
                    <label class="rtc-f"><span>Imposto R$</span><input class="rtc-is-v" type="number" step="0.01"></label>
                </div>
            </details>`;
        $('#rtc-itens').appendChild(div);

        const cstSel = div.querySelector('.rtc-cst'), ccSel = div.querySelector('.rtc-cc');
        cstSel.innerHTML = RTC.csts.map(c => `<option value="${c.codigo}">${c.codigo} — ${esc(c.descricao)}</option>`).join('');
        const fill = () => {
            const c = RTC.csts.find(x => x.codigo === cstSel.value);
            ccSel.innerHTML = (c ? c.classificacoesTributarias : [])
                .map(k => `<option value="${k.codigo}">${k.codigo} — ${esc(k.descricao)}</option>`).join('');
            RTC.hintRed(div);
        };
        cstSel.onchange = fill; fill();
        ccSel.onchange = () => RTC.hintRed(div);

        const cod = div.querySelector('.rtc-cod');
        cod.oninput = () => {
            RTC.mascara(cod, RTC.tipoAtual(div));
            clearTimeout(cod._t); cod._t = setTimeout(() => RTC.sugerir(div), 350);
        };
        cod.onpaste = () => setTimeout(() => { RTC.mascara(cod, RTC.tipoAtual(div)); RTC.sugerir(div); }, 0);
    },

    tipoAtual(div) { return div.querySelector('.chip.on')?.dataset.tipo || 'ncm'; },

    tipo(btn) {
        const div = btn.closest('.rtc-item');
        div.querySelectorAll('.chip').forEach(c => c.classList.remove('on'));
        btn.classList.add('on');
        const cod = div.querySelector('.rtc-cod');
        RTC.mascara(cod, btn.dataset.tipo);
        RTC.sugerir(div);
    },

    async sugerir(div) {
        await RTC.loadDados();
        const tipo = RTC.tipoAtual(div);
        const cod = div.querySelector('.rtc-cod').value.replace(/\D/g, '');
        const hint = div.querySelector('.rtc-hint');
        if (cod.length < 4) { hint.innerHTML = ''; return; }
        let desc = '';
        if (tipo === 'ncm') {
            desc = RTC.DBNCM[cod] || '';
            if (!desc) for (let L = cod.length - 1; L >= 4; L--) {
                if (RTC.DBNCM[cod.slice(0, L)]) { desc = RTC.DBNCM[cod.slice(0, L)]; break; }
            }
        } else {
            try {
                const r = await RTC.api(`dados-abertos/nbs?nbs=${cod}&data=${$('#rtc-data').value}`);
                desc = r.descricao || r.nome || '';
            } catch (e) {}
        }
        const vinc = RTC.DBV[(tipo === 'ncm' ? 'N' : 'S') + ':' + cod] || [];
        let html = desc ? `<div class="rtc-desc">${esc(desc)}</div>` : '';
        if (vinc.length) {
            html += vinc.map((v, i) =>
                `<button class="rtc-vchip" data-c="${v.c}" title="${esc([v.cond, v.exc].filter(Boolean).join(' | '))}">` +
                `<b>→ ${v.c}</b> ${esc(v.i)}${v.cond ? ' ⚠' : ''}</button>`).join('');
        }
        hint.innerHTML = html;
        hint.querySelectorAll('.rtc-vchip').forEach(b => b.onclick = () => {
            const info = RTC.DBCC[b.dataset.c];
            const cstSel = div.querySelector('.rtc-cst'), ccSel = div.querySelector('.rtc-cc');
            if (info && cstSel.value !== info.cst) { cstSel.value = info.cst; cstSel.onchange(); }
            ccSel.value = b.dataset.c;
            ccSel.onchange && ccSel.onchange();
        });
    },

    hintRed(div) {
        const cc = div.querySelector('.rtc-cc').value;
        const info = RTC.DBCC && RTC.DBCC[cc];
        let el = div.querySelector('.rtc-red');
        const rI = info ? +info.rIBS : 0, rC = info ? +info.rCBS : 0;
        if (info && (rI > 0 || rC > 0)) {
            if (!el) {
                el = document.createElement('div'); el.className = 'rtc-red';
                div.querySelector('.rtc-cc').after(el);
            }
            el.textContent = `redução: IBS ${rI}% · CBS ${rC}%`;
        } else if (el) el.remove();
    },

    /* ---------------- calcular ---------------- */
    async calcular() {
        if (!RTC.on) { toast('Motor offline.'); return; }
        const d = $('#rtc-data').value, ano = +d.slice(0, 4);
        const itens = [];
        document.querySelectorAll('.rtc-item').forEach((div, i) => {
            const tipo = RTC.tipoAtual(div);
            const it = {
                numero: i + 1,
                [tipo]: div.querySelector('.rtc-cod').value.replace(/\D/g, ''),
                cst: div.querySelector('.rtc-cst').value,
                cClassTrib: div.querySelector('.rtc-cc').value,
                baseCalculo: +div.querySelector('.rtc-bc').value,
                quantidade: +div.querySelector('.rtc-qtd').value,
                unidade: div.querySelector('.rtc-un').value
            };
            const isBc = div.querySelector('.rtc-is-bc').value;
            const isV = div.querySelector('.rtc-is-v').value;
            const temIS = isBc !== '' || isV !== '';
            if (temIS) {
                const bc = +isBc || it.baseCalculo;
                it.impostoSeletivo = { cst: '000', cClassTrib: '000001', baseCalculo: bc,
                    quantidade: it.quantidade, unidade: it.unidade, impostoInformado: +isV || 0 };
            }
            if (ano >= 2027) {
                it.aliquotasNominais = {
                    cbs: +($('#rtc-aCbs')?.value || 0), ibsEstadual: +($('#rtc-aUf')?.value || 0),
                    ibsMunicipal: +($('#rtc-aMun')?.value || 0)
                };
                if (it.impostoSeletivo)
                    it.aliquotasNominais.impostoSeletivo = { adValorem: +div.querySelector('.rtc-is-alq').value || 0 };
            }
            itens.push(it);
        });
        if (!itens.length) { toast('Adicione ao menos um item.'); return; }

        const payload = {
            id: 'sgo-mob-' + Date.now(), versao: '1.0.0',
            dhFatoGerador: d + 'T12:00:00-03:00',
            municipio: +$('#rtc-mun').value, uf: $('#rtc-uf').value, itens
        };
        const btn = $('#rtc-calc'); btn.disabled = true; btn.textContent = 'Calculando…';
        try {
            const res = await RTC.api('observabilidade/regime-geral', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            RTC.renderRes(res);
        } catch (e) {
            $('#rtc-res').innerHTML = `<div class="rtc-aviso erro"><b>Erro:</b> ${esc(e.message)}</div>`;
        } finally { btn.disabled = false; btn.textContent = 'Calcular tributos'; }
    },

    renderRes(res) {
        const fmt = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const pct = v => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 4 }) + '%';
        const EST = { CALCULADO: ['ok', 'Calculado'], CALCULO_SIMULADO: ['sim', 'Simulado'],
            INCONSISTENCIA_ENTRADA: ['erro', 'Inconsistência'], NAO_IMPLEMENTADO: ['erro', 'Não implementado'],
            FALHA_TECNICA: ['erro', 'Falha técnica'] };
        let html = '';
        (res.objetos || []).forEach(o => {
            const st = EST[o.estadoItem] || ['erro', o.estadoItem];
            const g = o.tribCalc?.IBSCBS?.gIBSCBS;
            const is = o.tribCalc?.IS;
            let corpo = '';
            if (g) corpo += `<div class="rtc-nums">
                <div><span>Base</span><b>${fmt(g.vBC)}</b></div>
                <div><span>CBS ${pct(g.gCBS?.pCBS)}</span><b>${fmt(g.gCBS?.vCBS)}</b></div>
                <div><span>IBS UF ${pct(g.gIBSUF?.pIBSUF)}</span><b>${fmt(g.gIBSUF?.vIBSUF)}</b></div>
                <div><span>IBS Mun ${pct(g.gIBSMun?.pIBSMun)}</span><b>${fmt(g.gIBSMun?.vIBSMun)}</b></div>
            </div>`;
            if (is) corpo += `<div class="rtc-nums"><div><span>Imposto Seletivo</span><b class="rtc-isval">${fmt(is.vIS)}</b></div>
                <div><span>Base IS</span><b>${fmt(is.vBCIS)}</b></div></div>`;
            if (g?.memoriaCalculo) corpo += `<details class="rtc-mem"><summary>Memória de cálculo</summary>
                <p>${esc(g.memoriaCalculo.cbs || '')}</p>
                <p>${esc(g.memoriaCalculo.ibsUF || '')}</p>
                <p>${esc(g.memoriaCalculo.ibsMun || '')}</p></details>`;
            (o.erros || []).forEach(e => { corpo += `<div class="rtc-aviso erro"><b>${esc(e.code || 'erro')}:</b> ${esc(e.detail || e.title)}</div>`; });
            html += `<div class="card rtc-res ${st[0]}">
                <div class="rtc-item-head"><b>Item ${o.nObj}</b><span class="rtc-badge ${st[0]}">${st[1]}</span></div>${corpo}</div>`;
        });
        const t = res.total?.tribCalc?.IBSCBSTot;
        if (t) {
            const vCBS = +(t.gCBS?.vCBS || 0), vIBS = +(t.gIBS?.vIBS || 0);
            html += `<div class="rtc-totais">
                <div><span>Base total</span><b>${fmt(t.vBCIBSCBS)}</b></div>
                <div><span>CBS</span><b>${fmt(vCBS)}</b></div>
                <div><span>IBS</span><b>${fmt(vIBS)}</b></div>
                ${res.total.tribCalc.ISTot ? `<div><span>IS</span><b class="rtc-isval">${fmt(res.total.tribCalc.ISTot.vIS)}</b></div>` : ''}
                <div><span>CBS+IBS</span><b>${fmt(vCBS + vIBS)}</b></div>
            </div>`;
        }
        $('#rtc-res').innerHTML = html;
        $('#rtc-res').scrollIntoView({ behavior: 'smooth', block: 'start' });
    },

    limpar() {
        $('#rtc-itens').innerHTML = '';
        $('#rtc-res').innerHTML = '';
        RTC.seq = 0; RTC.addItem();
    }
};
