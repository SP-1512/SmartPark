/**
 * OOAD Strategy Pattern Implementation for Parking Tariffs
 * Real-world capabilities: Vehicle categories (Car, Bike, EV), Overstay Penalties, and Peak Surge Pricing
 */

class VehiclePricingStrategy {
  calculate(baseHourlyRate, durationHours, overstayHours = 0, surgeMultiplier = 1.0) {
    throw new Error('Strategy must implement calculate()');
  }
}

class CarPricingStrategy extends VehiclePricingStrategy {
  calculate(baseHourlyRate, durationHours, overstayHours = 0, surgeMultiplier = 1.0) {
    const dHours = Math.max(0, Number(durationHours) || 0);
    const oHours = Math.max(0, Number(overstayHours) || 0);
    const rate = (baseHourlyRate * 1.0) * surgeMultiplier;
    const standardFee = rate * dHours;
    // Overstay penalty: 1.5x regular vehicle rate
    const penaltyFee = oHours * (rate * 1.5);
    return {
      baseRate: rate,
      standardFee: Math.round(standardFee),
      overstayHours: oHours,
      penaltyFee: Math.round(penaltyFee),
      surgeMultiplier,
      total: Math.round(standardFee + penaltyFee)
    };
  }
}

class BikePricingStrategy extends VehiclePricingStrategy {
  calculate(baseHourlyRate, durationHours, overstayHours = 0, surgeMultiplier = 1.0) {
    const dHours = Math.max(0, Number(durationHours) || 0);
    const oHours = Math.max(0, Number(overstayHours) || 0);
    // 50% discount for two-wheelers
    const bikeBase = (baseHourlyRate * 0.5) * surgeMultiplier;
    const standardFee = bikeBase * dHours;
    const penaltyFee = oHours * (bikeBase * 1.5);
    return {
      baseRate: bikeBase,
      standardFee: Math.round(standardFee),
      overstayHours: oHours,
      penaltyFee: Math.round(penaltyFee),
      surgeMultiplier,
      total: Math.round(standardFee + penaltyFee)
    };
  }
}

class EVPricingStrategy extends VehiclePricingStrategy {
  calculate(baseHourlyRate, durationHours, overstayHours = 0, surgeMultiplier = 1.0) {
    const dHours = Math.max(0, Number(durationHours) || 0);
    const oHours = Math.max(0, Number(overstayHours) || 0);
    // 1.2x rate for EV charging bay infrastructure
    const evBase = (baseHourlyRate * 1.2) * surgeMultiplier;
    const standardFee = evBase * dHours;
    const penaltyFee = oHours * (evBase * 1.5);
    return {
      baseRate: evBase,
      standardFee: Math.round(standardFee),
      overstayHours: oHours,
      penaltyFee: Math.round(penaltyFee),
      surgeMultiplier,
      total: Math.round(standardFee + penaltyFee)
    };
  }
}

class PricingContext {
  constructor() {
    this.strategies = {
      Car: new CarPricingStrategy(),
      Bike: new BikePricingStrategy(),
      EV: new EVPricingStrategy()
    };
  }

  getStrategy(vehicleType) {
    if (!vehicleType) return this.strategies.Car;
    const key = Object.keys(this.strategies).find(k => k.toLowerCase() === String(vehicleType).toLowerCase());
    return key ? this.strategies[key] : this.strategies.Car;
  }

  getFeeBreakdown(vehicleType, baseHourlyRate, durationHours, overstayHours = 0, occupancyRate = 0) {
    const surgeMultiplier = occupancyRate >= 0.8 ? 1.25 : 1.0;
    const strategy = this.getStrategy(vehicleType);
    return strategy.calculate(baseHourlyRate, durationHours, overstayHours, surgeMultiplier);
  }

  calculateFee(vehicleType, baseHourlyRate, durationHours, overstayHours = 0, occupancyRate = 0) {
    const breakdown = this.getFeeBreakdown(vehicleType, baseHourlyRate, durationHours, overstayHours, occupancyRate);
    return breakdown.total;
  }
}

module.exports = new PricingContext();
