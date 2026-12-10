const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const url = process.env.E2E_URL || "http://localhost:5173";
const jwt = (claims) =>
  [
    "eyJhbGciOiJSUzI1NiJ9",
    Buffer.from(JSON.stringify(claims)).toString("base64url"),
    "test-signature",
  ].join(".");
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
      }),
      page = await context.newPage();
    const identity = {
      sub: "a9c996fa-f780-4903-b3df-e6b337a95e47",
      cpf: "90000000841",
      nome: "Aluno SSO",
      perfil: "ALUNO",
    };
    const access = jwt(identity),
      id = jwt({ ...identity, nonce: "test-nonce" });
    let apiCalls = 0;
    await page.route("**/oauth2/token", async (route) => {
      const body = new URLSearchParams(route.request().postData());
      assert.equal(body.get("client_id"), "chaves");
      assert.equal(body.get("code_verifier"), "test-verifier");
      await route.fulfill({
        json: {
          access_token: access,
          id_token: id,
          refresh_token: "test-refresh",
          expires_in: 3600,
        },
      });
    });
    await page.route("**/api/**", async (route) => {
      assert.equal(route.request().headers().authorization, "Bearer " + access);
      apiCalls++;
      await route.fulfill({
        json: route.request().url().includes("/api/notifications")
          ? [
              {
                id: "return-1",
                type: "OVERDUE",
                roomId: "sala-114",
                responsibleName: "Aluno SSO",
                dueAt: "2026-12-07T13:00:00Z",
              },
            ]
          : route.request().url().includes("/api/rooms")
            ? [{ id: "sala-114", name: "Sala 114" }]
            : { content: [], totalPages: 0 },
      });
    });
    await page.goto(url + "/callback.html");
    await page.evaluate(() =>
      sessionStorage.setItem(
        "ifsistem-sso.chaves.pedido",
        JSON.stringify({
          state: "test-state",
          nonce: "test-nonce",
          verifier: "test-verifier",
        }),
      ),
    );
    await page.goto(url + "/callback.html?code=test-code&state=test-state");
    await page.getByRole("heading", { name: "Encontre seu espaço" }).waitFor();
    await page.getByRole("button", { name: /Sala 114/ }).waitFor();
    await page.route("**/availability?**", (route) => {
      const date = new URL(route.request().url()).searchParams.get("date");
      return route.fulfill({
        json: {
          roomId: "sala-114",
          date,
          zone: "America/Sao_Paulo",
          occupied: [],
          classes: [],
          available: [
            { startTime: date + "T10:00:00Z", endTime: date + "T23:00:00Z" },
          ],
        },
      });
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.getByRole("button", { name: /Sala 114/ }).click();
      await page.waitForFunction(
        () => document.activeElement?.id === "room-agenda",
      );
      const position = await page.locator("#room-agenda").boundingBox();
      assert.ok(
        position.y >= 0 && position.y < 900,
        "Agenda deve ficar visível após selecionar sala",
      );
    }

    assert.ok(apiCalls > 0);
    await page.getByText("Devolução em atraso", { exact: true }).waitFor();
    assert.equal(
      await page.getByRole("button", { name: "Pessoas", exact: true }).count(),
      0,
    );
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await page.reload();
    await page.getByRole("heading", { name: "Encontre seu espaço" }).waitFor();
    await page.route("**/oauth2/revoke", (route) =>
      route.fulfill({ status: 200, body: "" }),
    );
    await page.route("**/connect/logout?**", (route) => {
      assert.equal(
        new URL(route.request().url()).searchParams.get("client_id"),
        "chaves",
      );
      return route.fulfill({ status: 302, headers: { Location: url + "/" } });
    });
    await page.route("**/oauth2/authorize?**", (route) =>
      route.fulfill({ body: "Login do auth simulado" }),
    );
    await page.getByRole("button", { name: "Sair da conta" }).click();
    await page.waitForURL("**/oauth2/authorize?**");
    for (const path of ["/", "/index.html", "/login.html"]) {
      await page.goto(url + path);
      await page.waitForURL("**/oauth2/authorize?**");
    }
    await page.goto(url + "/callback.html?code=invalid&state=invalid");
    await page.getByRole("alert").waitFor();
    assert.ok(
      await page.getByRole("button", { name: "Tentar novamente" }).isVisible(),
    );
    assert.ok(page.url().includes("/callback.html"));
    await page.getByRole("button", { name: "Tentar novamente" }).click();
    await page.waitForURL("**/oauth2/authorize?**");
    const authorize = new URL(page.url());
    assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
    assert.equal(authorize.searchParams.get("client_id"), "chaves");
    for (const perfil of ["ALUNO", "PROFESSOR", "SERVIDOR", "ADMINISTRADOR"]) {
      const roleContext = await browser.newContext({
        viewport: { width: 390, height: 844 },
      });
      const rolePage = await roleContext.newPage();
      await roleContext.addInitScript(
        ({ access }) => {
          sessionStorage.setItem(
            "ifsistem-sso.chaves.tokens",
            JSON.stringify({
              access,
              refresh: "mock",
              id: access,
              expiraEm: Math.floor(Date.now() / 1000) + 3600,
            }),
          );
        },
        { access: jwt({ ...identity, perfil }) },
      );
      await rolePage.route("**/api/**", (route) =>
        route.fulfill({
          json: route.request().url().includes("/api/rooms")
            ? [
                { id: "sala-114", name: "Sala 114" },
                { id: "sala-115", name: "Sala 115" },
                { id: "laboratorio", name: "Laboratório de Informática" },
              ]
            : [],
        }),
      );
      await rolePage.goto(url + "/");
      await rolePage
        .getByRole("heading", { name: "Encontre seu espaço" })
        .waitFor();
      for (const path of ["/index.html", "/login.html"]) {
        await rolePage.goto(url + path);
        await rolePage
          .getByRole("heading", { name: "Encontre seu espaço" })
          .waitFor();
      }
      const reservationQueries = [];
      await rolePage.route("**/api/reservations?**", (route) => {
        reservationQueries.push(
          new URL(route.request().url()).searchParams.get("view"),
        );
        return route.fulfill({ json: { content: [], totalPages: 0 } });
      });
      await rolePage
        .getByRole("button", { name: "Reservas", exact: true })
        .click();
      await rolePage
        .getByRole("button", { name: "Histórico", exact: true })
        .click();
      await rolePage
        .getByText("Nenhuma reserva encontrada para esta consulta.")
        .waitFor();
      await rolePage.waitForFunction(
        () =>
          document.querySelector(
            '.reservation-tabs button[aria-pressed="true"]',
          )?.textContent === "Histórico",
      );
      await rolePage.waitForTimeout(100);
      assert.ok(reservationQueries.includes("HISTORY"));
      const link = rolePage.getByRole("button", {
        name: "Usuários",
        exact: true,
      });
      if (["SERVIDOR", "ADMINISTRADOR"].includes(perfil)) {
        assert.ok(await link.isVisible());
        let rows = [
          {
            id: "other-user",
            nome: "Maria SSO",
            email: "maria@ifsuldeminas.edu.br",
            matricula: "1234567",
            perfil: "PROFESSOR",
            ativo: true,
            status: "ATIVO",
          },
        ];
        await rolePage.route("**/usuarios**", async (route) => {
          const request = route.request();
          assert.ok(request.headers().authorization.startsWith("Bearer "));
          if (request.method() === "GET")
            return route.fulfill({
              json: {
                conteudo: rows,
                pagina: 0,
                totalPaginas: 1,
                totalElementos: rows.length,
              },
            });
          const body = request.postDataJSON();
          if (request.method() === "POST") {
            assert.equal(body.perfil, "PROFESSOR");
            assert.equal(body.senhaInicial, "Temporary123!");
            assert.equal(body.matricula, "7654321");
            rows.push({
              id: "created",
              nome: body.nome,
              email: body.email,
              perfil: body.perfil,
              ativo: true,
              status: "ATIVO",
            });
            return route.fulfill({ status: 201, json: rows[1] });
          }
          if (request.method() === "PUT") {
            assert.equal(body.matricula, "1234567");
            assert.equal(body.telefone, null);
            assert.equal(body.curso, null);
            rows[0] = { ...rows[0], ...body };
            return route.fulfill({ json: rows[0] });
          }
          return route.fulfill({
            status: 400,
            json: { status: 400, erro: "Erro de teste" },
          });
        });
        await link.click();
        await rolePage.getByText("Maria SSO", { exact: true }).waitFor();
        await rolePage
          .getByRole("button", { name: "Cadastrar usuário", exact: true })
          .click();
        await rolePage.getByLabel("Nome completo").fill("Novo professor");
        await rolePage
          .getByLabel("E-mail", { exact: true })
          .fill("novo@ifsuldeminas.edu.br");
        await rolePage.getByLabel("CPF", { exact: true }).fill("52998224725");
        await rolePage.getByLabel("SIAPE", { exact: true }).fill("7654321");
        await rolePage
          .getByLabel("Senha", { exact: true })
          .fill("Temporary123!");
        await rolePage
          .getByLabel("Confirmar senha", { exact: true })
          .fill("Temporary123!");
        await rolePage.getByRole("button", { name: "Salvar usuário" }).click();
        await rolePage
          .getByText("Alteração salva no IFSISTEM com sucesso.")
          .waitFor();
        await rolePage.getByText("Novo professor", { exact: true }).waitFor();
        await rolePage
          .getByRole("row")
          .filter({ hasText: "Maria SSO" })
          .getByRole("button", { name: "Editar", exact: true })
          .click();
        await rolePage.getByLabel("Nome completo").fill("Maria atualizada");
        await rolePage.getByRole("button", { name: "Salvar usuário" }).click();
        await rolePage.getByText("Maria atualizada", { exact: true }).waitFor();
      } else assert.equal(await link.count(), 0);
      assert.ok(
        await rolePage.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (["SERVIDOR", "ADMINISTRADOR"].includes(perfil)) {
        let checkouts = 0;
        await rolePage.route("**/api/keys/**", (route) => {
          const path = new URL(route.request().url()).pathname;
          if (path.endsWith("/checkout")) {
            checkouts++;
            assert.equal(
              route.request().postDataJSON().reservationId,
              "current-booking",
            );
            return route.fulfill({ status: 201, json: { id: "movement" } });
          }
          return route.fulfill({
            json: path.endsWith("/history")
              ? { content: [], totalPages: 0 }
              : checkouts
                ? [{ roomId: "sala-114", status: "CHECKED_OUT" }]
                : [],
          });
        });
        await rolePage.route("**/api/reservations?**", (route) =>
          route.fulfill({
            json: {
              content: [
                {
                  id: "current-booking",
                  requesterName: "Maria de teste",
                  requesterRegistration: "0012345",
                  roomId: "sala-114",
                  startTime: new Date(Date.now() - 60000).toISOString(),
                  endTime: new Date(Date.now() + 3600000).toISOString(),
                  status: "APPROVED",
                },
                {
                  id: "future",
                  roomId: "sala-115",
                  startTime: new Date(Date.now() + 3600000).toISOString(),
                  endTime: new Date(Date.now() + 7200000).toISOString(),
                  status: "APPROVED",
                },
                {
                  id: "pending",
                  roomId: "laboratorio",
                  startTime: new Date(Date.now() + 3600000).toISOString(),
                  endTime: new Date(Date.now() + 7200000).toISOString(),
                  status: "PENDING",
                },
              ],
              totalPages: 1,
            },
          }),
        );
        await rolePage
          .getByRole("button", { name: "Controle de chaves", exact: true })
          .click();
        const card = rolePage
          .locator(".checkout-card")
          .filter({ hasText: "Sala 114" });
        await card.waitFor();
        assert.ok(
          await card.getByText("Maria de teste", { exact: true }).isVisible(),
        );
        assert.ok(
          await card
            .getByText("Matrícula/SIAPE: 0012345", { exact: true })
            .isVisible(),
        );
        assert.ok(
          await rolePage
            .locator(".checkout-card")
            .filter({ hasText: "Sala 115" })
            .isDisabled(),
        );
        assert.ok(
          await rolePage
            .locator(".checkout-card")
            .filter({ hasText: "Aguardando aprovação" })
            .isDisabled(),
        );
        assert.ok(
          await rolePage
            .getByRole("button", { name: "Registrar retirada", exact: true })
            .isDisabled(),
        );
        await card.click();
        assert.equal(await card.getAttribute("aria-pressed"), "true");
        assert.equal(checkouts, 0);
        await rolePage
          .getByRole("heading", { name: "Registrar retirada", exact: true })
          .locator("..")
          .screenshot({ path: "/tmp/ifconect-checkout-cards.png" });
        await rolePage
          .getByRole("button", { name: "Registrar retirada", exact: true })
          .click();
        await rolePage.waitForFunction(() =>
          [...document.querySelectorAll(".checkout-card")].some(
            (card) =>
              card.textContent.includes("Sala 114") &&
              card.disabled &&
              card.textContent.includes("Chave já retirada"),
          ),
        );
        assert.equal(checkouts, 1);
      }
      if (perfil === "ADMINISTRADOR") {
        await rolePage
          .getByRole("button", { name: "Salas e disponibilidade", exact: true })
          .click();
        await rolePage.setViewportSize({ width: 1440, height: 1000 });
        await rolePage.evaluate(() => window.scrollTo(0, 0));
        await rolePage.waitForTimeout(150);
        await rolePage.screenshot({
          path: "/tmp/ifconect-design-desktop.png",
          fullPage: true,
        });
        for (const width of [320, 390, 768]) {
          await rolePage.setViewportSize({ width, height: 900 });
          assert.ok(
            await rolePage.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
            "Layout sem rolagem horizontal",
          );
        }
        await rolePage.setViewportSize({ width: 390, height: 844 });
        await rolePage.evaluate(() => window.scrollTo(0, 0));
        await rolePage.waitForTimeout(150);
        await rolePage.screenshot({
          path: "/tmp/ifconect-design-mobile.png",
          fullPage: true,
        });
      }
      await roleContext.close();
    }
    const errorContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    await errorContext.addInitScript(
      ({ access }) =>
        sessionStorage.setItem(
          "ifsistem-sso.chaves.tokens",
          JSON.stringify({
            access,
            refresh: "mock",
            id: access,
            expiraEm: Math.floor(Date.now() / 1000) + 3600,
          }),
        ),
      { access: jwt(identity) },
    );
    const errorPage = await errorContext.newPage();
    let recovered = false;
    await errorPage.route("**/api/**", async (route) => {
      if (route.request().url().includes("/api/rooms")) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        return recovered
          ? route.fulfill({ json: [{ id: "sala-114", name: "Sala 114" }] })
          : route.fulfill({
              status: 503,
              json: { detail: "Room source unavailable or invalid" },
            });
      }
      return route.fulfill({ json: [] });
    });
    await errorPage.goto(url + "/");
    await errorPage
      .getByText(
        "Carregando salas e laboratórios… A primeira consulta pode levar alguns instantes.",
        { exact: true },
      )
      .waitFor();
    await errorPage
      .getByRole("alert")
      .filter({ hasText: "Não foi possível atualizar os espaços" })
      .waitFor();
    assert.equal(
      await errorPage
        .getByText("0 espaços encontrados", { exact: true })
        .count(),
      0,
    );
    recovered = true;
    await errorPage
      .getByRole("button", { name: "Tentar novamente", exact: true })
      .click();
    await errorPage.getByRole("button", { name: /Sala 114/ }).waitFor();
    assert.equal(
      await errorPage
        .getByRole("alert")
        .filter({ hasText: "Não foi possível atualizar os espaços" })
        .count(),
      0,
    );
    await errorContext.close();
    const slowContext = await browser.newContext();
    await slowContext.addInitScript(() => {
      window.addEventListener("DOMContentLoaded", () => {
        window.IfsistemSSO.getToken = () => new Promise(() => {});
      });
    });
    const slowPage = await slowContext.newPage();
    await slowPage.goto(url + "/login.html");
    await slowPage.locator(".sso-spinner").waitFor();
    await slowPage.setViewportSize({ width: 1600, height: 805 });
    await slowPage.screenshot({ path: "/tmp/ifconect-loading-reference.png" });
    const spinner = await slowPage.locator(".sso-spinner").boundingBox();
    assert.ok(
      spinner.y < 230 && Math.abs(spinner.x + spinner.width / 2 - 800) < 2,
    );
    await slowPage.setViewportSize({ width: 390, height: 844 });
    assert.ok(
      await slowPage.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );

    assert.equal(
      await slowPage
        .getByText("Conectando ao IFSISTEM…", { exact: true })
        .count(),
      0,
    );
    await slowPage
      .getByText("Conectando ao IFSISTEM…", { exact: true })
      .waitFor({ timeout: 7000 });
    assert.equal(await slowPage.getByRole("button").count(), 0);
    await slowContext.close();
    console.log(
      "SSO_OK: callback, access token, identidade, sessao, logout, PKCE e celular; auth e API simulados.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
