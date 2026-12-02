@IsTest
private class ShipmentLabelFormatterTest {
    @IsTest
    static void formatsUppercaseLabel() {
        Assert.areEqual('SHIP S-42 -> LISBON', ShipmentLabelFormatter.format('S-42', 'Lisbon'));
    }
}
