/**
 * OOAD State Pattern Implementation for Slot Lifecycle Management
 * State Lifecycle: Available -> Reserved -> Occupied -> Available
 * Special state: Maintenance
 */

const SlotState = {
  AVAILABLE: 'available',
  RESERVED: 'reserved',
  OCCUPIED: 'occupied',
  MAINTENANCE: 'maintenance'
};

class SlotStateMachine {
  static canTransition(currentStatus, targetStatus) {
    const validTransitions = {
      [SlotState.AVAILABLE]: [SlotState.RESERVED, SlotState.OCCUPIED, SlotState.MAINTENANCE],
      [SlotState.RESERVED]: [SlotState.OCCUPIED, SlotState.AVAILABLE, SlotState.MAINTENANCE],
      [SlotState.OCCUPIED]: [SlotState.AVAILABLE, SlotState.MAINTENANCE],
      [SlotState.MAINTENANCE]: [SlotState.AVAILABLE]
    };

    return (validTransitions[currentStatus] || []).includes(targetStatus);
  }

  static validateTransition(currentStatus, targetStatus) {
    if (!this.canTransition(currentStatus, targetStatus)) {
      throw new Error(`Invalid slot transition from '${currentStatus}' to '${targetStatus}'`);
    }
  }
}

module.exports = {
  SlotState,
  SlotStateMachine
};
