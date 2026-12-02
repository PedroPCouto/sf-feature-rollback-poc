@IsTest
private class ShipmentSlaCalculatorTest {
    @IsTest
    static void mapsPriorityToDays() {
        Assert.areEqual(1, ShipmentSlaCalculator.slaDays('High'));
        Assert.areEqual(3, ShipmentSlaCalculator.slaDays('Medium'));
        Assert.areEqual(5, ShipmentSlaCalculator.slaDays('Low'));
        Assert.areEqual(5, ShipmentSlaCalculator.slaDays(null));
    }
}
