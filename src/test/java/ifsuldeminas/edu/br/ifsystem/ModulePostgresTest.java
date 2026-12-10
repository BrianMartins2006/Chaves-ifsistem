package ifsuldeminas.edu.br.ifsystem;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import ifsuldeminas.edu.br.ifsystem.keycontrol.api.KeyDtos.*;
import ifsuldeminas.edu.br.ifsystem.keycontrol.repository.KeyMovementRepository;
import ifsuldeminas.edu.br.ifsystem.keycontrol.service.KeyService;
import ifsuldeminas.edu.br.ifsystem.reservation.api.ReservationDtos.*;
import ifsuldeminas.edu.br.ifsystem.reservation.domain.*;
import ifsuldeminas.edu.br.ifsystem.reservation.repository.ReservationRepository;
import ifsuldeminas.edu.br.ifsystem.reservation.service.ReservationService;
import ifsuldeminas.edu.br.ifsystem.room.service.RoomService;

import ifsuldeminas.edu.br.ifsystem.usuario.domain.*;
import ifsuldeminas.edu.br.ifsystem.usuario.repository.UsuarioRepository;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;

import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;

import java.time.*;
import java.util.*;
import java.util.concurrent.*;

@SpringBootTest(properties = "spring.jpa.database-platform=org.hibernate.dialect.PostgreSQLDialect")
@org.springframework.context.annotation.Import(ModulePostgresTest.DatabaseConfiguration.class)
@AutoConfigureMockMvc
@org.springframework.test.annotation.DirtiesContext
class ModulePostgresTest {
    @org.springframework.boot.test.context.TestConfiguration(proxyBeanMethods = false)
    static class DatabaseConfiguration {
        @org.springframework.context.annotation.Bean(destroyMethod = "close")
        EmbeddedPostgres testPostgres() throws java.io.IOException {
            return EmbeddedPostgres.builder().setPort(0).start();
        }

        @org.springframework.context.annotation.Bean(destroyMethod = "close")
        com.zaxxer.hikari.HikariDataSource dataSource(EmbeddedPostgres testPostgres) {
            var source = new com.zaxxer.hikari.HikariDataSource();
            source.setJdbcUrl(testPostgres.getJdbcUrl("postgres", "postgres"));
            source.setUsername("postgres");
            source.setPassword("postgres");
            return source;
        }
    }

    @Autowired UsuarioRepository users;
    @Autowired ReservationRepository reservations;
    @Autowired KeyMovementRepository movements;
    @Autowired ReservationService service;
    @Autowired KeyService keys;
    @Autowired RoomService rooms;
    @Autowired MockMvc mvc;
    @org.springframework.test.context.bean.override.mockito.MockitoBean org.springframework.security.oauth2.jwt.JwtDecoder decoder;
    Usuario student, teacher, operator;
    @org.springframework.test.context.bean.override.mockito.MockitoBean Clock clock;
    Instant start, end;

    @BeforeEach
    void setup() {
        org.mockito.Mockito.when(decoder.decode(org.mockito.ArgumentMatchers.anyString())).thenAnswer(i -> SsoTestTokens.decode(i.getArgument(0)));
        SecurityContextHolder.clearContext();
        movements.deleteAll();
        reservations.deleteAll();
        users.deleteAll();
        student = user("90000001066", Perfil.ALUNO);
        teacher = user("90000002038", Perfil.PROFESSOR);
        operator = user("90000003000", Perfil.SERVIDOR);
        start = Instant.parse("2026-12-07T13:00:00Z");
        end = start.plusSeconds(3600);
        org.mockito.Mockito.when(clock.instant()).thenReturn(start.minusSeconds(60));
    }

    @AfterEach
    void clearSecurity() {
        SecurityContextHolder.clearContext();
    }

    private Usuario user(String cpf, Perfil role) {
        return users.save(
                new Usuario(
                        "Test",
                        cpf,
                        cpf + "@ifsuldeminas.edu.br",
                        cpf,
                        "unused-test-password",
                        null,
                        null,
                        null,
                        role));
    }

    private void login(Usuario user) {
        SecurityContextHolder.getContext()
                .setAuthentication(SsoTestTokens.authentication(user));
    }

    private UUID create(Usuario user, Instant from, Instant to) {
        login(user);
        return service.create(new CreateReservation("sala-114", from, to)).id();
    }

    private UUID approved() {
        UUID id = create(student, start, end);
        login(operator);
        service.approve(id);
        org.mockito.Mockito.when(clock.instant()).thenReturn(start.plusSeconds(1));
        return id;
    }

    private void expectStatus(int expected, org.junit.jupiter.api.function.Executable action) {
        assertEquals(
                expected,
                assertThrows(ResponseStatusException.class, action).getStatusCode().value());
    }

    @Test
    void validRequestIsPendingAndReferencesAuthenticatedUser() {
        UUID id = create(student, start, end);
        var response = service.find(id);
        assertEquals(student.getId(), response.requesterId());
        assertEquals(ReservationStatus.PENDING, response.status());
    }

    @Test
    void missingRoomIsRejected() {
        login(student);
        expectStatus(404, () -> service.create(new CreateReservation("missing", start, end)));
    }

    @Test
    void invalidIntervalsAreRejected() {
        login(student);
        expectStatus(400, () -> service.create(new CreateReservation("sala-114", end, start)));
        expectStatus(400, () -> service.create(new CreateReservation("sala-114", start, start)));
        expectStatus(400, () -> service.create(new CreateReservation("sala-114", null, end)));
    }

    @Test
    void authorizedApprovalRecordsReviewer() {
        UUID id = approved();
        var response = service.find(id);
        assertEquals(ReservationStatus.APPROVED, response.status());
        assertEquals(operator.getId(), response.reviewedBy());
        assertNotNull(response.reviewedAt());
    }

    @Test
    void studentsCannotApproveOrReject() {
        UUID id = create(student, start, end);
        expectStatus(403, () -> service.approve(id));
        expectStatus(403, () -> service.reject(id, new RejectReservation("No")));
    }

    @Test
    void rejectionIsRecordedAndRequiresReason() {
        UUID id = create(student, start, end);
        login(operator);
        expectStatus(400, () -> service.reject(id, new RejectReservation(" ")));
        var rejected = service.reject(id, new RejectReservation("Room maintenance"));
        assertEquals(ReservationStatus.REJECTED, rejected.status());
        assertEquals("Room maintenance", rejected.rejectionReason());
        expectStatus(409, () -> service.approve(id));
    }

    @Test
    void teacherHasPriorityOverPendingStudent() {
        UUID studentId = create(student, start, end), teacherId = create(teacher, start, end);
        login(operator);
        expectStatus(409, () -> service.approve(studentId));
        service.approve(teacherId);
        assertEquals(ReservationStatus.PENDING, service.find(studentId).status());
    }

    @Test
    void teacherDoesNotDisplaceApprovedReservation() {
        UUID studentId = approved();
        UUID teacherId = create(teacher, start, end);
        login(operator);
        expectStatus(409, () -> service.approve(teacherId));
        assertEquals(ReservationStatus.APPROVED, service.find(studentId).status());
    }

    @Test
    void adjacentReservationsAreAllowed() {
        approved();
        UUID id = create(student, end, end.plusSeconds(3600));
        login(operator);
        assertEquals(ReservationStatus.APPROVED, service.approve(id).status());
    }

    @Test
    void availabilityUsesApprovedReservationsAndClipsAtDayBoundaries() {
        LocalDate date = LocalDate.of(2026, 11, 13);
        ZoneId zone = ZoneId.of("America/Sao_Paulo");
        Instant midnight = date.atStartOfDay(zone).toInstant();
        var legacy = new ifsuldeminas.edu.br.ifsystem.reservation.domain.Reservation("sala-114", student, midnight, midnight.plusSeconds(8 * 3600));
        legacy.review(ReservationStatus.APPROVED, operator, null);
        reservations.saveAndFlush(legacy);
        create(student, midnight.plusSeconds(9 * 3600), midnight.plusSeconds(10 * 3600));
        login(operator);
        var availability = rooms.availability("sala-114", date);
        assertEquals(1, availability.occupied().size());
        assertEquals(midnight.plusSeconds(7 * 3600), availability.occupied().getFirst().startTime());
        assertEquals(midnight.plusSeconds(8 * 3600), availability.available().getFirst().startTime());
    }

    @Test
    void emptyDayIsEntirelyAvailableAndUnknownRoomIs404() {
        assertEquals(
                1, rooms.availability("sala-114", LocalDate.of(2030, 1, 1)).available().size());
        assertTrue(rooms.availability("sala-114", LocalDate.of(2030, 1, 1)).occupied().isEmpty());
        expectStatus(404, () -> rooms.find("missing"));
    }

    @Test
    void concurrentConflictingApprovalsHaveExactlyOneWinner() throws Exception {
        UUID first = create(student, start, end), second = create(student, start, end);
        assertEquals(
                List.of(200, 409),
                race(() -> service.approve(first), () -> service.approve(second)));
        assertEquals(
                1,
                reservations
                        .findOverlapping("sala-114", ReservationStatus.APPROVED, start, end)
                        .size());
    }

    @Test
    void concurrentApprovalOfSameReservationHasOneWinner() throws Exception {
        UUID id = create(student, start, end);
        assertEquals(List.of(200, 409), race(() -> service.approve(id), () -> service.approve(id)));
    }

    @Test
    void checkoutReturnAndHistoryPreserveAudit() {
        UUID id = approved();
        var movement = keys.checkout(new Checkout(id));
        assertEquals(student.getId(), movement.responsibleUserId());
        assertEquals(operator.getId(), movement.processedByUserId());
        assertTrue(
                keys.status().stream()
                        .anyMatch(
                                s ->
                                        s.roomId().equals("sala-114")
                                                && s.status().equals("CHECKED_OUT")));
        expectStatus(409, () -> keys.checkout(new Checkout(id)));
        expectStatus(409, () -> service.cancel(id));
        var returned = keys.checkin(new Checkin(movement.id()));
        assertEquals("RETURNED", returned.status());
        assertEquals(operator.getId(), returned.returnedByUserId());
        expectStatus(409, () -> keys.checkin(new Checkin(movement.id())));
        assertEquals(
                1, keys.history("sala-114", student.getId(), null, null, 0, 20).getTotalElements());
        assertTrue(keys.status().stream().allMatch(s -> s.status().equals("AVAILABLE")));
    }

    @Test
    void checkoutRequiresApprovedReservationAndCurrentPeriod() {
        UUID pending = create(student, start, end);
        login(operator);
        expectStatus(409, () -> keys.checkout(new Checkout(pending)));
        UUID future = create(student, end, end.plusSeconds(3600));
        login(operator);
        service.approve(future);
        expectStatus(409, () -> keys.checkout(new Checkout(future)));
        var pastReservation = new ifsuldeminas.edu.br.ifsystem.reservation.domain.Reservation("sala-114", student, start.minusSeconds(7200), start.minusSeconds(3600));
        pastReservation.review(ReservationStatus.APPROVED, operator, null);
        UUID past = reservations.saveAndFlush(pastReservation).getId();
        login(operator);
        expectStatus(409, () -> keys.checkout(new Checkout(past)));
        expectStatus(404, () -> keys.checkout(new Checkout(UUID.randomUUID())));
    }

    @Test
    void concurrentCheckoutsHaveExactlyOneWinner() throws Exception {
        UUID id = approved();
        assertEquals(
                List.of(200, 409),
                race(() -> keys.checkout(new Checkout(id)), () -> keys.checkout(new Checkout(id))));
        assertEquals(1, movements.findByCheckinAtIsNull().size());
    }

    @Test
    void concurrentReturnsHaveExactlyOneWinner() throws Exception {
        var movement = keys.checkout(new Checkout(approved()));
        assertEquals(
                List.of(200, 409),
                race(
                        () -> keys.checkin(new Checkin(movement.id())),
                        () -> keys.checkin(new Checkin(movement.id()))));
    }

    @Test
    void nonOperatorsCannotAccessKeyOperations() {
        UUID id = approved();
        login(student);
        expectStatus(403, () -> keys.checkout(new Checkout(id)));
        expectStatus(403, keys::status);
        expectStatus(403, () -> keys.history(null, null, null, null, 0, 20));
        expectStatus(403, () -> keys.checkin(new Checkin(UUID.randomUUID())));
    }

    @Test
    void reservationVisibilityAndCancellationRespectOwnership() {
        UUID id = create(student, start, end);
        login(teacher);
        expectStatus(403, () -> service.find(id));
        expectStatus(403, () -> service.cancel(id));
        assertEquals(0, service.search(null, null, null, null, null, 0, 20).getTotalElements());
        login(student);
        assertEquals(ReservationStatus.CANCELLED, service.cancel(id).status());
        expectStatus(409, () -> service.cancel(id));
    }

    @Test
    void historyFiltersByRoomResponsibleAndOverlappingPeriod() {
        var movement = keys.checkout(new Checkout(approved()));
        keys.checkin(new Checkin(movement.id()));
        assertEquals(0, keys.history("other", null, null, null, 0, 20).getTotalElements());
        assertEquals(0, keys.history(null, teacher.getId(), null, null, 0, 20).getTotalElements());
        assertEquals(1, keys.history(null, student.getId(), start, end, 0, 20).getTotalElements());
        expectStatus(400, () -> keys.history(null, null, end, start, 0, 20));
    }

    @Test
    void restEndpointsAcceptExistingJwtAndDoNotExposeUserSecrets() throws Exception {
        String token = SsoTestTokens.token(student);
        mvc.perform(get("/api/rooms").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").exists());
        mvc.perform(get("/api/rooms/missing").header("Authorization", "Bearer " + token))
                .andExpect(status().isNotFound());
        mvc.perform(
                        get("/api/rooms/sala-114/availability")
                                .param("date", "2026-11-13")
                                .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.zone").value("America/Sao_Paulo"));
        mvc.perform(
                        post("/api/reservations")
                                .header("Authorization", "Bearer " + token)
                                .contentType("application/json")
                                .content(
                                        "{\"roomId\":\"sala-114\",\"startTime\":\"2026-11-13T10:00:00Z\",\"endTime\":\"2026-11-13T11:00:00Z\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("PENDING"))
                .andExpect(jsonPath("$.requesterId").value(student.getId().toString()))
                .andExpect(jsonPath("$.requester").doesNotExist());
        mvc.perform(get("/api/keys/status").header("Authorization", "Bearer " + token))
                .andExpect(status().isForbidden());
    }

    @Test
    void anonymousAndInvalidTokensAreRejected() throws Exception {
        mvc.perform(get("/api/rooms")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/reservations").header("Authorization", "Bearer invalid"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void malformedRequestsReturn400() throws Exception {
        var token = SsoTestTokens.token(operator);
        mvc.perform(
                        get("/api/rooms/sala-114/availability")
                                .param("date", "invalid")
                                .header("Authorization", "Bearer " + token))
                .andExpect(status().isBadRequest());
        mvc.perform(
                        post("/api/reservations")
                                .contentType("application/json")
                                .content("{}")
                                .header("Authorization", "Bearer " + token))
                .andExpect(status().isBadRequest());
        mvc.perform(
                        post("/api/keys/checkout")
                                .contentType("application/json")
                                .content("{}")
                                .header("Authorization", "Bearer " + token))
                .andExpect(status().isBadRequest());
    }

    @Test
    void concurrentCancellationAndCheckoutCannotLeaveCancelledReservationWithActiveKey()
            throws Exception {
        UUID id = approved();
        assertEquals(
                List.of(200, 409),
                race(() -> service.cancel(id), () -> keys.checkout(new Checkout(id))));
        login(operator);
        if (service.find(id).status() == ReservationStatus.CANCELLED) {
            assertTrue(movements.findByCheckinAtIsNull().isEmpty());
        } else {
            assertEquals(1, movements.findByCheckinAtIsNull().size());
        }
    }

    @Test
    void operatorRestWorkflowSupportsReviewCheckoutReturnAndFilters() throws Exception {
        UUID id = create(student, start, end);
        String authorization = "Bearer " + SsoTestTokens.token(operator);
        SecurityContextHolder.clearContext();
        mvc.perform(
                        get("/api/reservations")
                                .param("status", "PENDING")
                                .header("Authorization", authorization))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(1));
        mvc.perform(
                        post("/api/reservations/" + id + "/approve")
                                .header("Authorization", authorization))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("APPROVED"));
        mvc.perform(get("/api/reservations/" + id).header("Authorization", authorization))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reviewedBy").value(operator.getId().toString()));
        org.mockito.Mockito.when(clock.instant()).thenReturn(start.plusSeconds(1));
        var result =
                mvc.perform(
                                post("/api/keys/checkout")
                                        .header("Authorization", authorization)
                                        .contentType("application/json")
                                        .content("{\"reservationId\":\"" + id + "\"}"))
                        .andExpect(status().isCreated())
                        .andExpect(jsonPath("$.status").value("CHECKED_OUT"))
                        .andReturn();
        String movementId =
                com.jayway.jsonpath.JsonPath.read(
                        result.getResponse().getContentAsString(), "$.id");
        mvc.perform(
                        post("/api/keys/checkin")
                                .header("Authorization", authorization)
                                .contentType("application/json")
                                .content("{\"movementId\":\"" + movementId + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("RETURNED"));
        mvc.perform(
                        get("/api/keys/history")
                                .param("roomId", "sala-114")
                                .header("Authorization", authorization))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(1));
        mvc.perform(
                        post("/api/reservations/" + id + "/cancel")
                                .header("Authorization", authorization))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CANCELLED"));
        UUID rejected = create(student, start, end);
        SecurityContextHolder.clearContext();
        mvc.perform(
                        post("/api/reservations/" + rejected + "/reject")
                                .header("Authorization", authorization)
                                .contentType("application/json")
                                .content("{\"reason\":\"Maintenance\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REJECTED"));
    }

    @Test
    void corsAllowsConfiguredFrontendAndHealthIsPublic() throws Exception {
        mvc.perform(options("/api/rooms").header("Origin", "http://localhost:5173")
                        .header("Access-Control-Request-Method", "GET")
                        .header("Access-Control-Request-Headers", "authorization"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"));
        mvc.perform(options("/api/rooms").header("Origin", "https://unknown.example")
                        .header("Access-Control-Request-Method", "GET"))
                .andExpect(status().isForbidden());
        mvc.perform(get("/health")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));
    }

    @Test
    void ssoUpsertsIdentityFromValidatedClaimsWithoutPassword() throws Exception {
        var fresh = Usuario.fromSso(UUID.randomUUID(), "Usuario SSO", "90000000841", Perfil.ALUNO);
        mvc.perform(get("/api/rooms").header("Authorization", "Bearer " + SsoTestTokens.token(fresh))).andExpect(status().isOk());
        var mirror = users.findById(fresh.getId()).orElseThrow();
        assertNull(mirror.getSenha()); assertEquals("Usuario SSO", mirror.getNome());
        fresh.syncSso("Nome atualizado", fresh.getCpf(), Perfil.SERVIDOR);
        mvc.perform(get("/api/keys/status").header("Authorization", "Bearer " + SsoTestTokens.token(fresh))).andExpect(status().isOk());
        mirror = users.findById(fresh.getId()).orElseThrow();
        assertEquals("Nome atualizado", mirror.getNome()); assertEquals(Perfil.SERVIDOR, mirror.getPerfil());
    }
    @Test
    void missingProfileHasNoRoleAndIsRejected() throws Exception {
        var token = org.springframework.security.oauth2.jwt.Jwt.withTokenValue("missing-profile").header("alg", "RS256")
            .subject(UUID.randomUUID().toString()).claim("nome", "Sem perfil").claim("cpf", "90000000841").build();
        org.mockito.Mockito.doReturn(token).when(decoder).decode("missing-profile");
        mvc.perform(get("/api/keys/status").header("Authorization", "Bearer missing-profile"))
            .andExpect(status().isForbidden());
    }
    @Test
    void localLoginAndUserManagementAreNoLongerAvailableAnonymously() throws Exception {
        mvc.perform(post("/auth/login").contentType("application/json").content("{}"))
            .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.status").value(401));
        mvc.perform(get("/administrador/usuarios").header("Authorization", "Bearer " + SsoTestTokens.token(student)))
            .andExpect(status().isForbidden());
    }
    @Test
    void approvalExpiresAtStartAndHistoryKeepsTheRequest() {
        UUID id=create(student,start,end); login(operator);
        assertEquals(1,service.searchView("PENDING",null,0,10).getTotalElements());
        org.mockito.Mockito.when(clock.instant()).thenReturn(start);
        expectStatus(409,()->service.approve(id));
        assertEquals(0,service.searchView("PENDING",null,0,10).getTotalElements());
        var history=service.searchView("HISTORY",null,0,10);
        assertEquals(ReservationStatus.EXPIRED,history.getContent().getFirst().status());
        assertEquals(1,reservations.count());
    }
    @Test
    void keyNotificationsRespectOwnerThresholdDeadlineAndReturn() throws Exception {
        var movement=keys.checkout(new Checkout(approved()));
        String owner="Bearer "+SsoTestTokens.token(student), other="Bearer "+SsoTestTokens.token(teacher), staff="Bearer "+SsoTestTokens.token(operator);
        org.mockito.Mockito.when(clock.instant()).thenReturn(end.minusSeconds(901));
        mvc.perform(get("/api/notifications").header("Authorization",owner)).andExpect(jsonPath("$.length()").value(0));
        org.mockito.Mockito.when(clock.instant()).thenReturn(end.minusSeconds(900));
        mvc.perform(get("/api/notifications").header("Authorization",owner)).andExpect(jsonPath("$[0].type").value("RETURN_SOON"));
        mvc.perform(get("/api/notifications").header("Authorization",other)).andExpect(jsonPath("$.length()").value(0));
        org.mockito.Mockito.when(clock.instant()).thenReturn(end);
        mvc.perform(get("/api/notifications").header("Authorization",staff)).andExpect(jsonPath("$[0].type").value("OVERDUE"));
        login(operator); keys.checkin(new Checkin(movement.id()));
        mvc.perform(get("/api/notifications").header("Authorization",owner)).andExpect(jsonPath("$.length()").value(0));
    }
    @Test
    void reservationViewsSeparateUpcomingCurrentAndHistoryAndProtectOwnership() {
        UUID id=approved();
        org.mockito.Mockito.when(clock.instant()).thenReturn(start.minusSeconds(1));
        login(student);assertEquals(1,service.searchView("UPCOMING",null,0,10).getTotalElements());
        login(teacher);assertEquals(0,service.searchView("UPCOMING",null,0,10).getTotalElements());
        login(student);org.mockito.Mockito.when(clock.instant()).thenReturn(start);
        assertEquals(1,service.searchView("CURRENT",null,0,10).getTotalElements());
        org.mockito.Mockito.when(clock.instant()).thenReturn(end);
        assertEquals(0,service.searchView("CURRENT",null,0,10).getTotalElements());
        assertEquals(1,service.searchView("HISTORY",null,0,10).getTotalElements());
    }
    @Test
    void ssoMirrorsNumericRegistrationClaimPreservingLeadingZeroes() throws Exception {
        var id=UUID.randomUUID();
        var token=org.springframework.security.oauth2.jwt.Jwt.withTokenValue("registration-claim").header("alg","RS256")
            .subject(id.toString()).claim("cpf","90000000841").claim("nome","Servidor teste").claim("perfil","SERVIDOR").claim("matricula","0012345").build();
        org.mockito.Mockito.doReturn(token).when(decoder).decode("registration-claim");
        mvc.perform(get("/api/rooms").header("Authorization","Bearer registration-claim")).andExpect(status().isOk());
        assertEquals("0012345",users.findById(id).orElseThrow().getMatricula());
        assertNull(users.findById(id).orElseThrow().getSenha());
    }
    @Test
    void todaysReservationsUseSaoPauloDayAndIncludePendingAndFutureWithOwnership() {
        create(student,start,end);
        create(student,start.minusSeconds(86400),end.minusSeconds(86400));
        create(student,start.plusSeconds(86400),end.plusSeconds(86400));
        create(teacher,start.plusSeconds(3600),end.plusSeconds(3600));
        login(student);
        assertEquals(1,service.searchView("TODAY",null,0,20).getTotalElements());
        login(operator);
        assertEquals(2,service.searchView("TODAY",null,0,20).getTotalElements());
        org.mockito.Mockito.when(clock.instant()).thenReturn(Instant.parse("2026-12-08T01:00:00Z"));
        assertEquals(2,service.searchView("TODAY",null,0,20).getTotalElements());
        org.mockito.Mockito.when(clock.instant()).thenReturn(Instant.parse("2026-12-08T03:00:00Z"));
        assertEquals(1,service.searchView("TODAY",null,0,20).getTotalElements());
    }
    @Test
    void reservationIncludesOnlyResponsibleDisplayDataAndStillProtectsOwnership() throws Exception {
        UUID id=create(student,start,end);
        mvc.perform(get("/api/reservations/"+id).header("Authorization","Bearer "+SsoTestTokens.token(student)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.requesterName").value(student.getNome()))
            .andExpect(jsonPath("$.requesterRegistration").value(student.getMatricula()))
            .andExpect(jsonPath("$.cpf").doesNotExist())
            .andExpect(jsonPath("$.email").doesNotExist())
            .andExpect(jsonPath("$.senha").doesNotExist());
        mvc.perform(get("/api/reservations/"+id).header("Authorization","Bearer "+SsoTestTokens.token(teacher)))
            .andExpect(status().isForbidden());
    }
    private List<Integer> race(Runnable first, Runnable second) throws Exception {
        var barrier = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            List<Future<Integer>> futures = new ArrayList<>();
            for (Runnable action : List.of(first, second))
                futures.add(
                        pool.submit(
                                () -> {
                                    login(operator);
                                    try {
                                        barrier.await(10, TimeUnit.SECONDS);
                                        action.run();
                                        return 200;
                                    } catch (ResponseStatusException ex) {
                                        return ex.getStatusCode().value();
                                    } finally {
                                        SecurityContextHolder.clearContext();
                                    }
                                }));
            List<Integer> results = new ArrayList<>();
            for (var future : futures) results.add(future.get(20, TimeUnit.SECONDS));
            return results.stream().sorted().toList();
        }
    }
}
