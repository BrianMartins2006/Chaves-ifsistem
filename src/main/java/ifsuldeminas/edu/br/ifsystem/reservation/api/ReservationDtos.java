package ifsuldeminas.edu.br.ifsystem.reservation.api;

import ifsuldeminas.edu.br.ifsystem.reservation.domain.*;

import java.time.Instant;
import java.util.UUID;

public final class ReservationDtos {
    private ReservationDtos() {}

    public record CreateReservation(String roomId, Instant startTime, Instant endTime) {}

    public record RejectReservation(String reason) {}

    public record ReservationResponse(
            UUID id,
            String roomId,
            UUID requesterId,
            Instant startTime,
            Instant endTime,
            ReservationStatus status,
            Instant createdAt,
            Instant updatedAt,
            UUID reviewedBy,
            Instant reviewedAt,
            String rejectionReason,
            String requesterName,
            String requesterRegistration) {
        public static ReservationResponse visible(Reservation r, Instant now) {
            var value = from(r);
            if (r.getStatus() != ReservationStatus.PENDING || r.getStartTime().isAfter(now)) return value;
            return new ReservationResponse(value.id(),value.roomId(),value.requesterId(),value.startTime(),value.endTime(),ReservationStatus.EXPIRED,value.createdAt(),value.updatedAt(),value.reviewedBy(),value.reviewedAt(),value.rejectionReason(),value.requesterName(),value.requesterRegistration());
        }
        public static ReservationResponse from(Reservation r) {
            return new ReservationResponse(
                    r.getId(),
                    r.getRoomId(),
                    r.getRequester().getId(),
                    r.getStartTime(),
                    r.getEndTime(),
                    r.getStatus(),
                    r.getCreatedAt(),
                    r.getUpdatedAt(),
                    r.getReviewedBy() == null ? null : r.getReviewedBy().getId(),
                    r.getReviewedAt(),
                    r.getRejectionReason(),
                    r.getRequester().getNome(),
                    r.getRequester().getMatricula());
        }
    }
}
