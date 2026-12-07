package ifsuldeminas.edu.br.ifsystem.notification;

import ifsuldeminas.edu.br.ifsystem.common.CurrentUser;
import ifsuldeminas.edu.br.ifsystem.keycontrol.repository.KeyMovementRepository;
import org.springframework.web.bind.annotation.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.beans.factory.annotation.Value;
import java.time.*;
import java.util.*;

@RestController
@RequestMapping("/api/notifications")
public class NotificationController {
 private final CurrentUser currentUser; private final KeyMovementRepository movements; private final Clock clock; private final Duration reminder;
 public NotificationController(CurrentUser currentUser,KeyMovementRepository movements,Clock clock,@Value("${app.keys.return-reminder:PT15M}") Duration reminder){this.currentUser=currentUser;this.movements=movements;this.clock=clock;this.reminder=reminder;}
 public record Notice(UUID id,String type,String roomId,UUID reservationId,UUID responsibleUserId,String responsibleName,Instant dueAt){}
 @GetMapping @Transactional(readOnly=true)
 public List<Notice> notices(){
  var user=currentUser.require();var now=clock.instant();
  var active=currentUser.isOperator(user)?movements.findByCheckinAtIsNull():movements.findByResponsibleUserIdAndCheckinAtIsNull(user.getId());
  return active.stream().filter(m->!now.isBefore(m.getReservation().getEndTime().minus(reminder)))
   .map(m->new Notice(m.getId(),now.isBefore(m.getReservation().getEndTime())?"RETURN_SOON":"OVERDUE",m.getRoomId(),m.getReservation().getId(),m.getResponsibleUser().getId(),m.getResponsibleUser().getNome(),m.getReservation().getEndTime()))
   .sorted(Comparator.comparing(Notice::dueAt)).toList();
 }
}
